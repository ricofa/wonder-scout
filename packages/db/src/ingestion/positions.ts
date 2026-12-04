/**
 * Owner-approved nine-position families (Prompt 23H-E/G). Exact source labels map to one family each; DMC, DML and DMR
 * all belong to DMF. Labels outside the map (for example `Sub`) have no family and are never counted in a population.
 */
export const NINE_POSITION_FAMILIES = ['GK', 'CB', 'FB', 'DMF', 'CMF', 'AMF', 'RWF', 'LWF', 'FW'] as const;
export type NinePositionFamily = (typeof NINE_POSITION_FAMILIES)[number];

const FAMILY_BY_EXACT_LABEL: Readonly<Record<string, NinePositionFamily>> = {
  GK: 'GK',
  DC: 'CB',
  DL: 'FB',
  DR: 'FB',
  DMC: 'DMF',
  DMR: 'DMF',
  DML: 'DMF',
  MC: 'CMF',
  AMC: 'AMF',
  AMR: 'RWF',
  MR: 'RWF',
  FWR: 'RWF',
  AML: 'LWF',
  ML: 'LWF',
  FWL: 'LWF',
  FW: 'FW',
};

/** Returns the nine-position family for an exact source label, or null when the label has no approved family. */
export function positionFamily(exactLabel: string): NinePositionFamily | null {
  return FAMILY_BY_EXACT_LABEL[exactLabel] ?? null;
}
