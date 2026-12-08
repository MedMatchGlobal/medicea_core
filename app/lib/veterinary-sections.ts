// Owner approved 8 December 2026: the veterinary summary follows the human rule and gives no dosing
// instructions. "Dosage" is replaced by "How to Use", copied from the label, in the same position.
export const VETERINARY_TOPICS = ['Active Ingredients','Strength','Formulation','Animal Species','Indications','How to Use','Contraindications','Warnings','Precautions','Side Effects','Interactions','Legal Classification','Storage','Manufacturer','Note'] as const;
export type VeterinarySection = {key: typeof VETERINARY_TOPICS[number]; bullets: string[]};
export function veterinarySections(input: unknown): VeterinarySection[] {
  const values = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  return VETERINARY_TOPICS.map(key => ({key, bullets:Array.isArray(values[key])
    ? (values[key] as unknown[]).filter((item): item is string => typeof item === 'string' && !!item.trim()).map(item => item.trim())
    : []}));
}
