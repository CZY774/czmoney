<script lang="ts">
  import { onMount } from "svelte";
  import { afterNavigate } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/stores";
  import MorphWord from "$lib/components/MorphWord.svelte";
  import { getSignedInUser } from "$lib/services/supabase";
  import { closestPage, pageAt, typedWord } from "$lib/utils/closestPage";

  // One word as large as the screen, and a tap on it is the way out: the page
  // that the address resembles most, or the page that did not load once more.

  let signedIn: boolean | null = null;
  let offline = false;
  let trying = false;
  // Without a page before this one, going back would leave the app
  let cameFromApp = false;
  let word: MorphWord;

  $: path = $page.url.pathname;
  $: missing = $page.status === 404;
  $: closest = closestPage(path, !!signedIn);
  // The layout has no header and tabs for these
  $: bare = !signedIn || path.startsWith("/auth/");
  $: failed = pageAt(path);
  $: name = failed?.name ?? "this page";

  function readable(address: string) {
    try {
      return decodeURIComponent(address);
    } catch {
      return address;
    }
  }

  async function tryAgain() {
    if (trying) return;
    trying = true;
    await word.even();
    location.reload();
  }

  afterNavigate(({ from }) => {
    cameFromApp = !!from;
  });

  onMount(() => {
    const online = () => {
      offline = false;
      if (!missing) location.reload();
    };
    const goneOffline = () => (offline = true);
    offline = !navigator.onLine;
    void getSignedInUser().then((user) => (signedIn = !!user));
    window.addEventListener("online", online);
    window.addEventListener("offline", goneOffline);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", goneOffline);
    };
  });
</script>

<svelte:head>
  <title>{missing ? "No page here" : "Page did not load"} - CZmoneY</title>
</svelte:head>

{#if signedIn !== null}
  <svelte:element this={bare ? "main" : "div"} class="error-page" class:bare>
    {#if bare}
      <a class="brand" href={resolve("/")}>CZmoneY</a>
    {/if}

    {#if missing}
      <h1>There is no page here</h1>
      <p class="caption">
        <span class="text-foreground">{readable(path)}</span> is not an address in
        this app.
      </p>
      <p class="lead">
        {closest.close
          ? `${closest.page.name} is the closest. Tap the word to open it.`
          : `Nothing comes close to it. Tap the word for ${closest.page.name}.`}
      </p>
      <a
        class="way-out"
        href={resolve(closest.page.href)}
        aria-label="Open {closest.page.name}"
      >
        {#key path}
          <MorphWord word={closest.page.word} typed={typedWord(path)} />
        {/key}
      </a>
    {:else}
      <h1>{offline ? "You are offline" : "This page did not load"}</h1>
      {#if offline}
        <p class="caption">
          This device does not have {name} yet. It opens by itself when the connection
          is back.
        </p>
      {:else if signedIn}
        <p class="caption">
          What you have saved is safe. Transactions that are not sent yet stay
          on this device.
        </p>
      {/if}
      {#if !offline}
        <p class="lead">Tap the word to try again.</p>
      {/if}
      <button
        type="button"
        class="way-out"
        disabled={offline}
        aria-label="Try {name} again"
        on:click={tryAgain}
      >
        {#key path}
          <MorphWord
            bind:this={word}
            word={failed?.word ?? "AGAIN"}
            uneven
            grey={offline}
          />
        {/key}
      </button>
    {/if}

    {#if cameFromApp}
      <button type="button" class="action" on:click={() => history.back()}
        >Go back</button
      >
    {/if}
    {#if !missing && !offline}
      <p class="caption">
        Error {$page.status}{$page.error?.message
          ? `, ${$page.error.message}`
          : ""}
      </p>
    {/if}
  </svelte:element>
{/if}

<style>
  /* Fills the screen between the header and the tabs. --around is what the
     layout has above and below. */
  .error-page {
    --around: 160px;
    display: flex;
    max-width: 1040px;
    min-height: max(
      420px,
      calc(100dvh - var(--around) - env(safe-area-inset-bottom, 0px))
    );
    flex-direction: column;
    align-items: flex-start;
    margin: 0 auto -28px;
  }

  .bare {
    --around: 0px;
    margin-bottom: 0;
    padding: 0 16px 16px;
  }

  .brand {
    display: flex;
    height: 52px;
    align-items: center;
    margin-bottom: 8px;
    font-size: 17px;
    font-weight: 600;
    letter-spacing: -0.02em;
  }

  h1 {
    display: flex;
    min-height: 44px;
    align-items: center;
    font-size: 20px;
    font-weight: 600;
    line-height: 1.2;
  }

  .caption {
    max-width: 62ch;
    color: var(--color-ink-2);
    font-size: 15px;
    overflow-wrap: anywhere;
    text-wrap: pretty;
  }

  .lead {
    padding-top: 18px;
  }

  .way-out {
    position: relative;
    display: block;
    width: 100%;
    min-height: 150px;
    max-height: 540px;
    flex: 1;
    margin: 10px 0 14px;
  }

  .way-out:disabled {
    cursor: default;
  }

  .action {
    min-height: 44px;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
  }

  @media (width >= 48rem) {
    .error-page {
      --around: 88px;
      margin-bottom: 0;
    }

    .bare {
      --around: 0px;
    }

    .way-out {
      max-height: 460px;
    }
  }

  @media (width >= 70rem) {
    .error-page:not(.bare) {
      --around: 96px;
    }
  }
</style>
