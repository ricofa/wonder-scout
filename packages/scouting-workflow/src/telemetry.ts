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
};

export type LensTelemetryOptions = {
  /** Lens base URL, for example http://localhost:3080. Spans go to its OTLP trace endpoint. */
  baseUrl: string;
  publicKey: string;
  secretKey: string;
  environment: string;
  release: string;
  exportTimeoutMs?: number;
};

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
    agentObserver: createOtelObserver({ tracer, captureMode: 'safe', serviceName: 'wonderscout-scouting-workflow' }),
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
      return await fn();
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
