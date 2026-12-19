const component = (name) => {
  const fn = () => null;
  Object.defineProperty(fn, 'name', { value: name });
  return fn;
};
export const Alert = component('Alert');
export const DialogButtons = component('DialogButtons');
export const Field = component('Field');
export const Input = component('Input');
export const Row = component('Row');
export const Select = component('Select');
export const Stack = component('Stack');
export const Text = component('Text');
export const Textarea = component('Textarea');
