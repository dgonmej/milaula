/*
 * What is asked about a board besides its name (ML-31), for the dialogs of lib/dialogs.ts: subject and school year as
 * lists, and the cover colour and pictogram below them.
 */
import { COVER_COLORS, GRADES, SUBJECTS, type CoverColor, type Details, type Grade, type Subject } from './catalog.ts';
import { choosePictogram, pictogramImage, pictogramUrl } from './pictograms.ts';

const NONE = 'none';
const chosen = <T extends string>(value: string | undefined) => (value && value !== NONE ? (value as T) : undefined);
const options = (list: Record<string, string>, none: string) => [
  { value: NONE, label: none },
  ...Object.entries(list).map(([value, label]) => ({ value, label })),
];

/** name() is what the board is called so far, to look for its pictogram */
export function coverForm(current: Details, name: () => string) {
  const fields = [
    { name: 'subject', label: 'Materia (opcional)', value: current.subject ?? NONE, options: options(SUBJECTS, 'Sin materia') },
    { name: 'grade', label: 'Curso (opcional)', value: current.grade ?? NONE, options: options(GRADES, 'Sin curso') },
  ];

  const colors = document.createElement('fieldset');
  colors.className = 'cover-colors';
  const legend = document.createElement('legend');
  legend.textContent = 'Color de portada';
  colors.append(legend);
  for (const [value, label] of Object.entries({ [NONE]: 'Ninguno', ...COVER_COLORS })) {
    const option = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'cover-color';
    radio.value = value;
    radio.checked = value === (current.color ?? NONE);
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    if (value !== NONE) swatch.style.background = `var(--ml-note-${value})`;
    option.append(radio, swatch, label);
    colors.append(option);
  }

  let pictogram = current.pictogram;
  const row = document.createElement('div');
  row.className = 'cover-pictogram';
  const preview = document.createElement('span');
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'retry';
  const draw = () => {
    preview.replaceChildren(...(pictogram ? [pictogramImage(pictogramUrl(pictogram))] : []));
    pick.textContent = pictogram ? 'Cambiar pictograma…' : 'Elegir pictograma…';
    // Seen inside this dialog, so its licence is named here too
    note.hidden = !pictogram;
  };
  const note = document.createElement('p');
  note.textContent = 'Pictograma: Sergio Palao, ARASAAC (Gobierno de Aragón), CC BY-NC-SA.';
  pick.addEventListener('click', async () => {
    const title = name().trim();
    await choosePictogram(title || 'tablero nuevo', pictogram, async (value) => {
      pictogram = value ?? undefined;
      draw();
    }, title);
    pick.focus();
  });
  draw();
  row.append(preview, pick, note);

  const element = document.createElement('div');
  element.className = 'cover-fields';
  element.append(colors, row);

  return {
    fields,
    element,
    /** What has been chosen, with the values of the lists */
    read(values: Record<string, string>): Details {
      return {
        color: chosen<CoverColor>(colors.querySelector<HTMLInputElement>('input:checked')?.value),
        pictogram,
        subject: chosen<Subject>(values.subject),
        grade: chosen<Grade>(values.grade),
      };
    },
  };
}
