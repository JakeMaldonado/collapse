const MEDICAL_TOPICS = new Set(['medical', 'first-aid'])

// Deliberately broad: a false positive only adds a notice, a false negative hides one.
const MEDICAL_WORDS =
  /\b(frostbite|frostnip|hypotherm\w*|heat ?stroke|dehydrat\w*|wounds?|bleed\w*|blood|burns?|burned|fractur\w*|broken (arm|leg|bone|rib|ankle|wrist)|sprain\w*|infect\w*|fever|pain|painful|symptoms?|diagnos\w*|treat(ing|ment|ments)?|medic\w*|medication|drugs?|dos(e|age|es)|antibiotic\w*|pills?|injur\w*|sick|ill(ness)?|disease|poison\w*|vomit\w*|diarrh\w*|nausea|rash|allerg\w*|anaphyla\w*|cpr|chok\w*|unconscious|concussion|stroke|heart attack|seizure\w*|pregnan\w*|childbirth|labou?r|tooth\w*|dental|stitch\w*|sutur\w*|splint\w*|tourniquet|bandag\w*|first aid|doctor|hospital|bites?|bitten|sting\w*|snake ?bite|ticks?|lyme|rabies|tetanus|giardia\w*|cough|breath\w*|asthma|diabet\w*|insulin|swollen|swelling|cramp\w*|headache|migraine)\b/i

export const isMedicalQuestion = (question: string): boolean => MEDICAL_WORDS.test(question)
export const isMedicalTopic = (topic: string): boolean => MEDICAL_TOPICS.has(topic)
