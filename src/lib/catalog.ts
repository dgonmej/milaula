/*
 * How boards are told apart and found (ML-31): the lists of school years, subjects and cover colours, the same codes
 * that the API takes, and the filters of the list of boards.
 */

/** Three years of Infantil and six of Primaria; and, for special needs (ML-32), what is not tied to one of them */
export const GRADES = {
  infant3: 'Infantil 3 años',
  infant4: 'Infantil 4 años',
  infant5: 'Infantil 5 años',
  primary1: '1.º de Primaria',
  primary2: '2.º de Primaria',
  primary3: '3.º de Primaria',
  primary4: '4.º de Primaria',
  primary5: '5.º de Primaria',
  primary6: '6.º de Primaria',
  cycle1: 'Primer ciclo de Primaria',
  cycle2: 'Segundo ciclo de Primaria',
  cycle3: 'Tercer ciclo de Primaria',
  enclave: 'Aula enclave',
  adult_transition: 'Transición a la vida adulta',
  several: 'Varios niveles',
} as const;
export type Grade = keyof typeof GRADES;

/** Areas of Primaria in the Canary Islands, the three fields of the «aulas enclave», what is worked on as support, and another one */
export const SUBJECTS = {
  language: 'Lengua Castellana y Literatura',
  math: 'Matemáticas',
  environment: 'Conocimiento del Medio',
  english: 'Primera Lengua Extranjera',
  second_language: 'Segunda Lengua Extranjera',
  arts: 'Educación Artística',
  physical: 'Educación Física',
  values: 'Valores Cívicos y Éticos',
  religion: 'Religión',
  emotional: 'Educación Emocional y para la Creatividad',
  personal_autonomy: 'Autonomía personal',
  social_autonomy: 'Autonomía social',
  communication: 'Comunicación y representación',
  literacy: 'Lectoescritura',
  reasoning: 'Cálculo y razonamiento',
  attention: 'Atención y memoria',
  oral_language: 'Lenguaje oral',
  social_skills: 'Habilidades sociales',
  motor_skills: 'Motricidad',
  other: 'Otra',
} as const;
export type Subject = keyof typeof SUBJECTS;

/** What the material of a card is for (ML-18, ML-32): about the material, never about a pupil */
export const SUPPORT = {
  ordinary: 'Currículo ordinario',
  reinforcement: 'Refuerzo',
  adapted: 'Adaptación curricular (AC)',
  significant: 'Adaptación significativa (ACUS)',
  extension: 'Ampliación (altas capacidades)',
} as const;
export type Support = keyof typeof SUPPORT;

/** The title that goes before each of these in a list to choose from: they are too many to be read in one go */
const HEADINGS: Record<string, string> = {
  infant3: 'Infantil',
  primary1: 'Primaria',
  enclave: 'Aula enclave y grupos',
  language: 'Áreas de Primaria',
  personal_autonomy: 'Ámbitos de aula enclave',
  literacy: 'Aprendizajes de apoyo',
  other: 'Otras',
};

/** A list to choose from, for the dialogs: first, choosing nothing. The titles cannot be chosen */
export const choices = (list: Record<string, string>, none: { value: string; label: string }) => [
  none,
  ...Object.entries(list).flatMap(([value, label]) => {
    const heading = HEADINGS[value];
    return [...(heading ? [{ value: `heading-${value}`, label: heading, disabled: true }] : []), { value, label }];
  }),
];

/** What a card may carry to be found (ML-18) */
export type Tags = { grade?: Grade; subject?: Subject; support?: Support };

export const COVER_COLORS = { yellow: 'Amarillo', blue: 'Azul', green: 'Verde', pink: 'Rosa', purple: 'Morado' } as const;
export type CoverColor = keyof typeof COVER_COLORS;

export type Details = { color?: CoverColor; pictogram?: number; subject?: Subject; grade?: Grade };

/** Without accents or capitals, as one types in a hurry */
export const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es').trim();

export type Filter = { text: string; subject: string; grade: string };

export const matches = (board: Details & { name: string }, { text, subject, grade }: Filter) =>
  plain(board.name).includes(plain(text)) && (!subject || board.subject === subject) && (!grade || board.grade === grade);
