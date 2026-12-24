/** 12500000 as 12.500.000 */
export const digits = (amount: number) =>
  Math.round(amount).toLocaleString("id-ID");

/** Reads an amount that is being typed, sets its dots and keeps the cursor before the same digit */
export function typedAmount(field: HTMLInputElement, maxDigits: number) {
  let after = field.value
    .slice(field.selectionEnd ?? field.value.length)
    .replace(/\D/g, "").length;
  const amount = Number(field.value.replace(/\D/g, "").slice(0, maxDigits));
  const text = amount ? digits(amount) : "";
  let at = text.length;
  while (after > 0 && at > 0) if (/\d/.test(text[--at])) after--;
  field.value = text;
  field.setSelectionRange(at, at);
  return amount;
}
