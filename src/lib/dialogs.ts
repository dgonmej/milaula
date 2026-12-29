/* Small dialogs made on the fly with dgonmej-ui: ask for one or two texts, choose something, or confirm it. */
import { messageOf } from './api.ts';
import { icon, type IconName } from './icons.ts';
import { busy, waiting } from './loading.ts';

type Field = {
  name: string;
  label: string;
  value?: string;
  type?: string;
  placeholder?: string;
  helper?: string;
  /** With these, it is a list to choose from */
  options?: { value: string; label: string; disabled?: boolean }[];
  /** A box for several lines */
  multiline?: boolean;
  /** It can be left empty */
  optional?: boolean;
  maxlength?: string;
};
type Input = HTMLElement & { value: string; error?: string; options?: Field['options'] };
type Dialog = HTMLElement & { show(): void; close(value?: string): void };
type Button = HTMLElement & { disabled: boolean };

interface Options {
  heading: string;
  description?: string;
  fields?: Field[];
  /** Anything else to choose, below the fields */
  extra?: HTMLElement;
  /** Something to know about what has been written so far; it does not stop anything */
  notice?: (values: Record<string, string>) => string | undefined;
  /** Text of the button that does it, with a verb */
  action: string;
  /** The one beside that text; without it, a tick, or a bin if it is dangerous */
  actionIcon?: IconName;
  danger?: boolean;
  /** If it throws, the dialog stays open with the message */
  run: (values: Record<string, string>) => Promise<void>;
}

/** Resolves when the dialog closes: true if it was done, even if it was closed while saving; false if not */
export function ask({ heading, description, fields = [], extra, notice, action, actionIcon, danger = false, run }: Options) {
  return new Promise<boolean>((resolve) => {
    const dialog = document.createElement('dgonmej-ui-dialog') as Dialog;
    dialog.setAttribute('heading', heading);
    if (description) dialog.setAttribute('description', description);

    const inputs = fields.map(({ options, multiline, optional, ...field }) => {
      const tag = options ? 'dgonmej-ui-select' : multiline ? 'dgonmej-ui-textarea' : 'dgonmej-ui-text-field';
      const input = document.createElement(tag) as Input;
      for (const [name, value] of Object.entries(field)) if (value !== undefined && name !== 'value') input.setAttribute(name, value);
      if (options) input.options = options;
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
    const values = () => Object.fromEntries(inputs.map((input, i) => [fields[i]!.name, input.value.trim()]));
    // Always there, empty: a screen reader only reads what changes inside
    const aside = document.createElement('p');
    aside.className = 'dialog-notice';
    aside.setAttribute('role', 'status');
    if (notice) body.addEventListener('ui-input', () => (aside.textContent = notice(values()) ?? ''));
    body.append(...inputs, ...(extra ? [extra] : []), ...(notice ? [aside] : []), problem);

    const button = (text: string, variant: string, picture: IconName) => {
      const element = document.createElement('dgonmej-ui-button') as Button;
      element.slot = 'actions';
      element.setAttribute('variant', variant);
      element.append(icon(picture), text);
      return element;
    };
    const cancel = button('Cancelar', 'secondary', 'x');
    cancel.dataset.close = '';
    const accept = button(action, danger ? 'danger' : 'primary', actionIcon ?? (danger ? 'trash-2' : 'check'));
    dialog.append(body, cancel, accept);

    let done = false;
    let sending = false;
    let saving: Promise<void> = Promise.resolve();
    const submit = async () => {
      if (sending || done) return;
      const empty = inputs.find((input, i) => !input.value.trim() && !fields[i]!.optional);
      if (empty) {
        empty.error = 'Rellena este dato.';
        empty.focus();
        return;
      }
      sending = true;
      problem.hidden = true;
      const release = busy(accept);
      let wait: HTMLElement | undefined;
      const end = waiting('Un momento…', (message) => {
        if (!wait) {
          wait = document.createElement('p');
          wait.className = 'dialog-wait';
          wait.setAttribute('role', 'status');
          body.append(wait);
        }
        wait.textContent = message;
      });
      try {
        const request = run(values()).then(() => {
          done = true;
        });
        saving = request.catch(() => {});
        await request;
        dialog.close('done');
      } catch (error) {
        problem.textContent = messageOf(error);
        problem.hidden = false;
      } finally {
        end();
        wait?.remove();
        release();
        sending = false;
      }
    };
    accept.addEventListener('ui-click', submit);
    body.addEventListener('keydown', (event) => {
      // On a list, Enter may open it; in a box of several lines, it starts another one; on a button, it presses it
      if (event.key !== 'Enter' || event.isComposing || (event.target as Element).matches('dgonmej-ui-select, dgonmej-ui-textarea, button')) return;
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
