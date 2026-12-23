<script lang="ts">
  import { onMount } from "svelte";
  import type { HTMLInputAttributes } from "svelte/elements";
  import { displayFontReady, fieldStyle } from "$lib/utils/elasticType";

  // A field whose text is wide while it is short and narrows as it grows, so a
  // long email address stays readable from end to end. Colors come from AuthPage.

  export let id: string;
  export let label: string;
  export let type: "email" | "password";
  export let value = "";
  export let placeholder: string;
  export let autocomplete: HTMLInputAttributes["autocomplete"];
  /** What AuthPage says when this field is empty or not valid */
  export let hint: string;
  export let minlength: number | undefined = undefined;
  export let disabled = false;

  let input: HTMLInputElement;
  let width = 0;
  let ready = false;
  let visible = false;

  $: shown = !value
    ? placeholder
    : type === "password" && !visible
      ? "•".repeat(value.length)
      : value;
  $: style = ready && width ? fieldStyle(shown, width - 4) : "";

  onMount(() => {
    // Same as bind:clientWidth, which svelte-check rejects on an input with a dynamic type
    const observer = new ResizeObserver(() => (width = input.clientWidth));
    observer.observe(input);
    void displayFontReady().then(() => (ready = true));
    return () => observer.disconnect();
  });
</script>

<div class="field">
  <label for={id}>{label}</label>
  <div class="row">
    <input
      bind:this={input}
      bind:value
      {id}
      type={type === "password" && visible ? "text" : type}
      {style}
      {placeholder}
      {autocomplete}
      {minlength}
      {disabled}
      required
      autocapitalize="none"
      spellcheck="false"
      data-hint={hint}
    />
    {#if type === "password"}
      <button
        type="button"
        aria-label="{visible ? 'Hide' : 'Show'} {label.toLowerCase()}"
        on:click={() => (visible = !visible)}
        >{visible ? "Hide" : "Show"}</button
      >
    {/if}
  </div>
</div>

<style>
  .field {
    padding-top: 18px;
  }

  label {
    display: block;
    color: var(--soft);
    font-size: 14px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    border-bottom: 1px solid var(--line);
  }

  .row:focus-within {
    border-color: var(--accent);
    box-shadow: 0 1px var(--accent);
  }

  input {
    flex: 1;
    min-width: 0;
    height: 52px;
    background: none;
    color: var(--color-foreground);
    font-family: var(--font-display);
    /* Over the 16px that app.css sets for phones; fieldStyle never goes under 17 */
    font-size: var(--size, 24px) !important;
    font-feature-settings: "liga" 0;
    font-kerning: none;
    /* Otherwise small letters get whole-pixel widths, up to 13px off over a long address */
    text-rendering: geometricPrecision;
    line-height: 1;
    outline: 0;
  }

  input::placeholder {
    color: var(--empty);
    opacity: 1;
  }

  /* A saved login: keep the page's colors instead of the browser's */
  input:-webkit-autofill {
    box-shadow: inset 0 0 0 60px var(--page);
    -webkit-text-fill-color: var(--color-foreground);
  }

  button {
    flex: none;
    min-width: 44px;
    height: 44px;
    text-align: right;
  }
</style>
