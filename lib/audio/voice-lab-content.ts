/** Identical material for each provider candidate; never tailor text to a voice. */
export const VOICE_LAB_WORDS = ['apple','water','comfortable','vegetable','environment','world','three','clothes','through','schedule','particularly','literally','rural','sixth'] as const;
export const VOICE_LAB_SENTENCES = [
  'Could you tell me where the nearest station is?',
  'I really enjoyed talking with you yesterday.',
  'Would you like a glass of water?',
  'The environment has changed considerably over the last few years.',
  'I work with international clients, so clear communication is very important.',
  'I read English every day.',
  'I read the report yesterday.',
] as const;
export const VOICE_LAB_SPEEDS = [0.85,1,1.15] as const;
