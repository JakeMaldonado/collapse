/** Topic ids from specs/SPEC.md section 6, plus "general" for whole-library reference packs. */
export const TOPIC_IDS = [
  'general', 'water', 'fire-heat', 'shelter', 'cold', 'first-aid', 'medical', 'plants', 'hunting',
  'tools-weapons', 'food', 'growing', 'navigation', 'hazards', 'scavenging', 'power', 'comms',
  'repair', 'rebuild-materials', 'rebuild-tech', 'community',
] as const
export type TopicId = (typeof TOPIC_IDS)[number]
export const isTopic = (value: string): value is TopicId => (TOPIC_IDS as readonly string[]).includes(value)

export const TOPIC_LABELS: Record<TopicId, string> = {
  general: 'General reference',
  water: 'Water',
  'fire-heat': 'Fire and heat',
  shelter: 'Shelter',
  cold: 'Cold and winter',
  'first-aid': 'First aid',
  medical: 'Medical',
  plants: 'Plants',
  hunting: 'Hunting, trapping, fishing',
  'tools-weapons': 'Tools and weapons',
  food: 'Food',
  growing: 'Growing food',
  navigation: 'Navigation',
  hazards: 'Hazards',
  scavenging: 'Scavenging',
  power: 'Power',
  comms: 'Radio and signalling',
  repair: 'Repair',
  'rebuild-materials': 'Making materials',
  'rebuild-tech': 'Rebuilding technology',
  community: 'Community',
}
export const topicLabel = (id: string): string => (isTopic(id) ? TOPIC_LABELS[id] : id)
