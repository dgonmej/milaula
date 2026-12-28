/* Small dialogs made on the fly with dgonmej-ui: ask for one or two texts, or confirm something. */
import { messageOf } from './api.ts';

type Field = { name: string; label: string; value?: string; type?: string; placeholder?: string; helper?: string };
type TextField = HTMLElement & { value: string; error: string };
type Dialog = HTMLElement & { show(): void; close(value?: string): void };
type Button = HTMLElement & { disabled: boolean };

interface Options {
  heading: string;
  description?: string;
  fields?: Field[];
  /** Text of the button that does it, with a verb */
  action: string;
  danger?: boolean;
  /** If it throws, the dialog stays open with the message */
  run: (values: Record<string, string>) => Promise<void>;
}

/** Resolves when the dialog closes: true if it was done, even if it was closed while saving; false if not */
export function ask({ heading, description, fields = [], action, danger = false, run }: Options) {
  return new Promise<boolean>((resolve) => {
    const dialog = document.createElement('dgonmej-ui-dialog') as Dialog;
    dialog.setAttribute('heading', heading);
    if (description) dialog.setAttribute('description', description);

    const inputs = fields.map((field) => {
      const input = document.createElement('dgonmej-ui-text-field') as TextField;
      for (const [name, value] of Object.entries(field)) if (value !== undefined && name !== 'value') input.setAttribute(name, value);
      input.value = field.value ?? '';
      input.addEventListener('ui-input', () => (input.error = ''));
      return input;
    });
    const body = document.createElement('div');
    body.className = 'dialog-fields';
    const problem = document.createElement('p');
    problem.className = 'dialog-error';
    problem.setAttribute('role', 'alert');
    problem.hidden = true;
    body.append(...inputs, problem);

    const button = (text: string, variant: string) => {
      const element = document.createElement('dgonmej-ui-button') as Button;
      element.slot = 'actions';
      element.setAttribute('variant', variant);
      element.textContent = text;
      return element;
    };
    const cancel = button('Cancelar', 'secondary');
    cancel.dataset.close = '';
    const accept = button(action, danger ? 'danger' : 'primary');
    dialog.append(body, cancel, accept);

    let done = false;
    let busy = false;
    let saving: Promise<void> = Promise.resolve();
    const submit = async () => {
      if (busy || done) return;
      const values = Object.fromEntries(inputs.map((input, i) => [fields[i]!.name, input.value.trim()]));
      const empty = inputs.find((input) => !input.value.trim());
      if (empty) {
        empty.error = 'Rellena este dato.';
        empty.focus();
        return;
      }
      busy = accept.disabled = true;
      problem.hidden = true;
      try {
        const request = run(values).then(() => {
          done = true;
        });
        saving = request.catch(() => {});
        await request;
        dialog.close('done');
      } catch (error) {
        problem.textContent = messageOf(error);
        problem.hidden = false;
      } finally {
        busy = accept.disabled = false;
      }
    };
    accept.addEventListener('ui-click', submit);
    body.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      submit();
    });
    dialog.addEventListener('ui-close', async () => {
      dialog.remove();
      await saving;
      resolve(done);
    });
    document.body.append(dialog);
    // Once its parts exist
    customElements.whenDefined('dgonmej-ui-dialog').then(() => {
      dialog.show();
      requestAnimationFrame(() => inputs[0]?.focus());
    });
  });
}
