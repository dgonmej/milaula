/*
 * How boards are told apart and found (ML-31): the lists of school years, subjects and cover colours, the same codes
 * that the API takes, and the filters of the list of boards.
 */

/** Three years of Infantil and six of Primaria */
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
} as const;
export type Grade = keyof typeof GRADES;

/** Areas of Primaria in the Canary Islands, and another one */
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
  other: 'Otra',
} as const;
export type Subject = keyof typeof SUBJECTS;

/** How much help the activity of a card asks for (ML-18): about the activity, never about a pupil */
export const SUPPORT = { none: 'Sin apoyo', some: 'Algo de apoyo', high: 'Mucho apoyo' } as const;
export type Support = keyof typeof SUPPORT;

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
