<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import { resolve } from "$app/paths";
  import ElasticHeading from "$lib/components/ElasticHeading.svelte";

  // The frame of the signed-out pages: a title as wide as the screen, one line
  // for an error, then the fields and one wide button, or a message.

  /** One entry per line on a phone */
  export let title: string[];
  /** Words on the button. Without them the page is a message, not a form. */
  export let submit = "";
  export let busy = false;
  export let error = "";
  /** Cobalt instead of black */
  export let blue = false;
  /** The page linked at the top right */
  export let other: "/auth/login" | "/auth/register" = "/auth/login";
  /** A message page that ends with a button to the sign-in page */
  export let back = false;

  const dispatch = createEventDispatcher<{ submit: void }>();
  let form: HTMLFormElement;

  // The browser decides which field is wrong; the words come from that field
  function send() {
    const wrong = form.querySelector<HTMLInputElement>("input:invalid");
    if (wrong) {
      error = wrong.dataset.hint ?? "";
      wrong.focus();
      return;
    }
    if (!navigator.onLine) {
      error = "You are offline. Nothing was sent.";
      return;
    }
    error = "";
    dispatch("submit");
  }
</script>

<div class="page" class:blue data-page={blue ? "blue" : undefined}>
  <header>
    <a class="brand" href={resolve("/")}>CZmoneY</a>
    <a class="other" href={resolve(other)}
      >{other === "/auth/login" ? "Sign in" : "Create account"}</a
    >
  </header>
  <main>
    <ElasticHeading lines={title} />
    <div class="body">
      {#if error}
        <p class="error" role="alert"><i></i><span>{error}</span></p>
      {/if}
      {#if submit}
        <form bind:this={form} novalidate on:submit|preventDefault={send}>
          <slot />
          <button type="submit" class="send" disabled={busy}>{submit}</button>
        </form>
      {:else}
        <slot />
        {#if back}
          <a class="send" href={resolve("/auth/login")}>Back to sign in</a>
        {/if}
      {/if}
      <slot name="after" />
    </div>
  </main>
</div>

<style>
  /* AuthField reads these too */
  .page {
    --page: var(--color-background);
    --soft: var(--color-ink-2);
    --line: var(--color-ink-3);
    --empty: var(--color-ink-3);
    --accent: var(--color-blue-text);
    --flag: var(--color-critical);
    --button: var(--color-primary);
    display: flex;
    min-height: 100vh;
    flex-direction: column;
    padding: 0 16px calc(24px + env(safe-area-inset-bottom, 0px));
    background: var(--page);
  }

  /* Red on cobalt has a contrast of about 1 to 1, so everything is white here */
  .page.blue {
    --page: var(--color-primary);
    --soft: #fff;
    --line: #fff;
    --empty: color-mix(in srgb, #fff 80%, var(--color-primary));
    --accent: #fff;
    --flag: #fff;
    --button: #000;
  }

  .blue :global(:focus-visible) {
    outline-color: #fff;
  }

  header {
    display: flex;
    height: 52px;
    flex: none;
    align-items: center;
    justify-content: space-between;
  }

  header a {
    display: flex;
    min-height: 44px;
    align-items: center;
  }

  .brand {
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.02em;
  }

  .other {
    color: var(--accent);
    font-size: 15px;
  }

  main {
    display: flex;
    flex: 1;
    flex-direction: column;
  }

  .error {
    display: flex;
    gap: 9px;
    padding-top: 14px;
    font-size: 15px;
  }

  .error i {
    width: 11px;
    height: 10px;
    flex: none;
    margin-top: 6px;
    background: var(--flag);
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
  }

  .send {
    display: flex;
    width: calc(100% + 32px);
    height: 68px;
    align-items: center;
    margin: 28px -16px 0;
    padding: 0 16px;
    background: var(--button);
    color: #fff;
    font-family: var(--font-display);
    font-size: 22px !important;
    font-variation-settings:
      "wdth" 125,
      "wght" 850;
    white-space: nowrap;
  }

  .send:hover {
    background: color-mix(in srgb, var(--button) 85%, #fff);
  }

  .send:disabled {
    opacity: 0.6;
  }

  @media (width <= 22rem) {
    .send {
      font-size: 20px !important;
      font-variation-settings:
        "wdth" 85,
        "wght" 850;
    }
  }

  @media (width >= 48rem) {
    .page {
      padding-inline: 32px;
    }

    header {
      height: 72px;
    }

    .body {
      width: 100%;
      max-width: 480px;
    }

    .send {
      width: 100%;
      margin-inline: 0;
    }
  }

  /* PC: the title at the top, the form at the bottom left */
  @media (width >= 70rem) {
    .page {
      padding-inline: 48px;
      padding-bottom: 48px;
    }

    .body {
      margin-top: auto;
    }
  }
</style>
