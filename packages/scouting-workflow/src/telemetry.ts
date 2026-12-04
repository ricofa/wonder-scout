import { createOtelObserver, createAnviaIdGenerator } from '@anvia/otel';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { SpanStatusCode, trace, type Attributes, type Tracer } from '@opentelemetry/api';
import { BatchSpanProcessor, RandomIdGenerator } from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';

/**
 * Tracing for one workflow process. The Agent's observer and the workflow's own spans share one tracer, so a run is
 * one trace in Lens. Attributes carry ids, counts, and stable codes only: never prompts, player text, or secrets.
 */
export type WorkflowTelemetry = {
  tracer: Tracer;
  /** Agent observer bound to the same tracer. Captures in safe mode, so inputs and outputs are not recorded. */
  agentObserver: ReturnType<typeof createOtelObserver>;
  /** Capture mode of the observer. Model output text is recorded on spans only in `full` mode. Default `safe`. */
  captureMode?: LensCaptureMode;
  /** Redaction applied to any captured text (credentials and configured secrets). Required for `full` capture. */
  redact?: (value: unknown) => unknown;
};

/**
 * `safe` records no prompt, response, error or metadata bodies. `full` records them for local observability; every
 * captured value then passes through `redactForCapture` first. Default `safe`.
 */
export type LensCaptureMode = 'safe' | 'full';

export type LensTelemetryOptions = {
  /** Lens base URL, for example http://localhost:3080. Spans go to its OTLP trace endpoint. */
  baseUrl: string;
  publicKey: string;
  secretKey: string;
  environment: string;
  release: string;
  exportTimeoutMs?: number;
  captureMode?: LensCaptureMode;
  /** Extra exact values to redact from captured bodies (for example the model API key). */
  secrets?: readonly string[];
};

const REDACTED = '[REDACTED]';

/** Credential-shaped substrings: bearer and basic auth, API keys (`sk-…`), and cookie-style session pairs. */
const CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi,
  /Basic\s+[A-Za-z0-9+\/]+=*/g,
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /(authorization|cookie|set-cookie)\s*[:=]\s*[^\s,;"]+/gi,
  /\b(session_token|better-auth[\w.-]*)=[^\s;,"]+/gi,
];

/** Object keys whose values are never captured, whatever they contain. */
const SENSITIVE_KEY = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api[_-]?key|password|secret|token|session_token)$/i;

/**
 * Redacts exact secret values and credential-shaped strings from any JSON-like value, recursively. Used as the
 * capture transform in `full` mode, so keys and session cookies never reach Lens even if a prompt or error echoes them.
 */
export function redactForCapture(value: unknown, secrets: readonly string[] = []): unknown {
  const exact = secrets.filter((s) => s.length >= 6);
  const scrub = (text: string): string => {
    let out = text;
    for (const secret of exact) out = out.split(secret).join(REDACTED);
    for (const pattern of CREDENTIAL_PATTERNS) out = out.replace(pattern, REDACTED);
    return out;
  };
  const walk = (input: unknown): unknown => {
    if (typeof input === 'string') return scrub(input);
    if (Array.isArray(input)) return input.map(walk);
    if (input !== null && typeof input === 'object') {
      return Object.fromEntries(
        Object.entries(input).map(([k, v]) => [k, SENSITIVE_KEY.test(k) ? REDACTED : walk(v)]),
      );
    }
    return input;
  };
  return walk(value);
}

export type LensTelemetry = WorkflowTelemetry & {
  /** Exports buffered spans. Call before exit so a short run is not lost. */
  flush(): Promise<void>;
  shutdown(): Promise<void>;
};

const TRACER_NAME = 'wonderscout.scouting-workflow';

/**
 * Builds a tracer provider that exports to the Lens OTLP endpoint with Basic auth, mirroring what @anvia/lens does
 * internally. The public Lens client does not expose a span API, so the workflow owns its provider.
 */
export function createLensTelemetry(options: LensTelemetryOptions): LensTelemetry {
  const captureMode = options.captureMode ?? 'safe';
  const secrets = [options.publicKey, options.secretKey, ...(options.secrets ?? [])];
  const observer =
    captureMode === 'full'
      ? {
          captureMode,
          transformInput: (v: unknown) => redactForCapture(v, secrets),
          transformOutput: (v: unknown) => redactForCapture(v, secrets),
          transformError: (m: string) => String(redactForCapture(m, secrets)),
          transformMetadata: (m: Record<string, unknown>) => redactForCapture(m, secrets) as Record<string, unknown>,
        }
      : { captureMode };
  const auth = `Basic ${Buffer.from(`${options.publicKey}:${options.secretKey}`).toString('base64')}`;
  const exporter = new OTLPTraceExporter({
    url: `${options.baseUrl.replace(/\/+$/, '')}/api/public/otel/v1/traces`,
    headers: { Authorization: auth },
    timeoutMillis: options.exportTimeoutMs ?? 10_000,
  });
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({
      'service.name': 'wonderscout-scouting-workflow',
      'deployment.environment.name': options.environment,
      'anvia.release': options.release,
    }),
    idGenerator: createAnviaIdGenerator(new RandomIdGenerator()),
    spanProcessors: [new BatchSpanProcessor(exporter)],
  });
  // Registers the context manager so child spans (the Agent and its tool calls) nest under the workflow span.
  provider.register();
  const tracer = provider.getTracer(TRACER_NAME);
  return {
    tracer,
    agentObserver: createOtelObserver({ tracer, serviceName: 'wonderscout-scouting-workflow', ...observer }),
    captureMode,
    redact: (value: unknown) => redactForCapture(value, secrets),
    flush: () => provider.forceFlush(),
    shutdown: () => provider.shutdown(),
  };
}

/** Runs `fn` inside a child span of the active span. Records only a stable failure code on error. */
export async function traced<T>(
  deps: { telemetry?: WorkflowTelemetry | undefined },
  name: string,
  attributes: Attributes,
  fn: () => Promise<T>,
): Promise<T> {
  const tracer = deps.telemetry?.tracer;
  if (tracer === undefined) return fn();
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      const result = await fn();
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.name : 'unknown' });
      throw error;
    } finally {
      span.end();
    }
  });
}

/** Adds attributes to the active span, if tracing is on. Used for run ids and outcome fields. */
export function setActiveAttributes(attributes: Attributes): void {
  trace.getActiveSpan()?.setAttributes(attributes);
}
