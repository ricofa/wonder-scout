import { Card } from '../ui/card';

interface UnavailablePageProps {
  title: string;
  description: string;
}

/** Placeholder for routes that are reserved but not built yet. Shows no records and no fabricated data. */
export function UnavailablePage({ title, description }: UnavailablePageProps) {
  return (
    <section aria-labelledby="unavailable-heading" className="mx-auto max-w-3xl">
      <h1 id="unavailable-heading" className="text-[1.75rem] font-semibold leading-9 tracking-tight">
        {title}
      </h1>
      <Card className="mt-6 flex flex-col gap-2 p-6">
        <p className="text-sm leading-[22px] text-foreground">{description}</p>
        <p className="text-sm leading-[22px] text-muted-foreground">
          This page is reserved for a later release. No data is shown here.
        </p>
      </Card>
    </section>
  );
}
