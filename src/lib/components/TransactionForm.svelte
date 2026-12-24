<script lang="ts">
  import { createEventDispatcher, onMount, tick } from "svelte";
  import ConfirmDelete from "$lib/components/ConfirmDelete.svelte";
  import { getAccessToken, getSignedInUser } from "$lib/services/supabase";
  import { queueTransaction, clearTransactionCache } from "$lib/services/sync";
  import { generateIdempotencyKey } from "$lib/utils/idempotency";
  import { displayFontReady, figureStyle } from "$lib/utils/elasticType";
  import { toast } from "$lib/stores/toast";
  import { localDateString } from "$lib/utils/localDate";
  import type { Category } from "$lib/types";

  // One transaction on a cobalt screen. It grows out of what was tapped and
  // shrinks back into it, or into the date a new transaction belongs to. On a
  // wide screen it stands beside the calendar, which stays in use.

  type Place = DOMRect | null;

  export let isOpen = false;
  export let categories: Category[] = [];
  export let transaction: {
    id?: string;
    txn_date: string;
    category_id?: string;
    type: string;
    amount: number;
    description?: string;
  } | null = null;
  /** Date a new transaction starts with, YYYY-MM-DD */
  export let date = localDateString();
  /** Times each category was used, by id: the most used come first */
  export let usage: Record<string, number> = {};
  /** What was tapped to open the screen. Without it, the add button. */
  export let origin: Element | null = null;
  /** Brings a day into view and gives the place of its date */
  export let placeOf: (date: string) => Promise<Place> = async () => null;
  /** Stands in the right column instead of covering the page */
  export let beside = false;
  /** What is typed so far, for the page beside it. Null while it is closed. */
  export let draft: {
    id: string;
    txn_date: string;
    category_id: string | null;
    type: string;
    amount: number;
    description: string;
  } | null = null;

  /** For a date that is clicked in the calendar */
  export function setDate(date: string) {
    form.txn_date = date;
  }

  const dispatch = createEventDispatcher();

  const TYPES = [
    ["expense", "Expense"],
    ["income", "Income"],
  ];
  const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "000", "0"];
  // The server takes at most 999.999.999
  const MAX_DIGITS = 9;

  const emptyForm = () => ({
    txn_date: date,
    category_id: "",
    type: "expense",
    amount: "",
    description: "",
  });
  let form = emptyForm();

  let user: { id: string } | null = null;
  let isOffline = false;

  function handleOnline() {
    isOffline = false;
  }

  function handleOffline() {
    isOffline = true;
  }

  onMount(() => {
    let disposed = false;
    async function initializeForm() {
      const signedIn = await getSignedInUser();
      if (disposed) return;
      user = signedIn;

      // Monitor online status
      isOffline = !navigator.onLine;
      window.addEventListener("online", handleOnline);
      window.addEventListener("offline", handleOffline);
    }

    void initializeForm();
    void displayFontReady().then(() => (fontReady = true));

    return () => {
      disposed = true;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  });

  /* ---- filled in when it opens, so nothing changes while it closes ---- */

  let wasOpen = false;
  let order: Record<string, number> = {};
  // With a mouse there is a keyboard, so the keypad stays away
  let withPad = true;
  $: if (isOpen !== wasOpen) {
    wasOpen = isOpen;
    if (isOpen) begin();
  }

  function begin() {
    order = usage;
    asking = false;
    withPad = !matchMedia("(pointer: fine)").matches;
    form = transaction
      ? {
          txn_date: transaction.txn_date,
          category_id: transaction.category_id || "",
          type: transaction.type,
          amount: String(Math.round(transaction.amount)),
          description: transaction.description || "",
        }
      : emptyForm();
  }

  $: draft =
    isOpen && beside && !closing
      ? {
          ...form,
          id: transaction?.id ?? "draft",
          category_id: form.category_id || null,
          amount: Number(form.amount),
        }
      : null;

  // Archived categories stay hidden, except the one the edited transaction uses
  $: choices = categories
    .filter(
      (cat) =>
        cat.type === form.type &&
        (!cat.archived || cat.id === form.category_id),
    )
    .sort((a, b) => (order[b.id] ?? 0) - (order[a.id] ?? 0));

  /* ---- amount ---- */

  let fontReady = false;
  let width = 0;
  let height = 0;
  let digits: HTMLElement;

  $: shown = Number(form.amount || 0).toLocaleString("id-ID");
  $: digitStyle =
    fontReady && width && height
      ? figureStyle(shown, 850, width, height - 4)
      : "visibility:hidden";

  function setAmount(next: string) {
    const amount = next.replace(/^0+/, "");
    if (amount.length > MAX_DIGITS || amount === form.amount) return;
    const grew = amount.length > form.amount.length;
    form.amount = amount;
    if (calm()) return;
    digits?.animate(
      { transform: [`scaleY(${grew ? 0.88 : 1.08})`, "scaleY(1)"] },
      { duration: 220, easing: "cubic-bezier(0.34, 1.8, 0.64, 1)" },
    );
  }

  const press = (key: string) => setAmount(form.amount + key);
  const erase = () => setAmount(form.amount.slice(0, -1));

  function typeAmount(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    // A pasted "27.500,00" is 27500
    setAmount(input.value.replace(/[.,]\d{1,2}$/, "").replace(/\D/g, ""));
    input.value = form.amount;
  }

  function handleKeydown(event: KeyboardEvent) {
    if (!isOpen || closing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      void cancel();
    } else if (event.key === "Tab" && !beside) keepFocus(event);
    // Digits count wherever the focus is, except in a field
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target instanceof Element && target.matches("input:not([type=radio])"))
      return;
    if (/^\d$/.test(event.key)) press(event.key);
    else if (event.key === "Backspace") erase();
  }

  /* ---- type, category, date ---- */

  function changeType() {
    const current = categories.find((cat) => cat.id === form.category_id);
    if (current?.type !== form.type) form.category_id = "";
  }

  function showWord(word: Element | null | undefined, smooth = !calm()) {
    word?.scrollIntoView({
      inline: "center",
      block: "nearest",
      behavior: smooth ? "smooth" : "auto",
    });
  }

  function describeDate(key: string) {
    const today = localDateString();
    const day = new Date(`${key}T00:00:00`);
    const name = day.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: key.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
    });
    if (key === today) return `Today, ${name}`;
    return `${day.toLocaleDateString("en-GB", { weekday: "short" })}, ${name}`;
  }

  function moveDate(by: number) {
    const [year, month, day] = form.txn_date.split("-").map(Number);
    form.txn_date = localDateString(new Date(year, month - 1, day + by));
  }

  function pickDate(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    if (input.value) form.txn_date = input.value;
    else input.value = form.txn_date;
    // A tapped date keeps its focus mark otherwise
    if (withPad) input.blur();
  }

  function showDatePicker(event: Event) {
    try {
      (event.currentTarget as HTMLInputElement).showPicker();
    } catch {
      // Not supported: the field itself still takes a date
    }
  }

  /* ---- opening and closing ---- */

  const EXPO = "cubic-bezier(0.87, 0, 0.13, 1)";
  const FLIGHT = "cubic-bezier(0.65, 0, 0.2, 1)";
  const WHOLE = "inset(0px 0px 0px 0px)";
  let screen: HTMLElement;
  let closing = false;
  // Colors the place of the scrollbar on a PC, once the page is covered
  let covered = false;
  let focusedBefore: Element | null = null;

  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  function startPlace(): Place {
    const add = document.querySelector('a[aria-label="Add transaction"]');
    for (const element of [origin, add]) {
      const box = element?.isConnected && element.getBoundingClientRect();
      if (box && box.width > 0) return box;
    }
    return null;
  }

  function clipTo(place: DOMRect) {
    const area = screen.getBoundingClientRect();
    return `inset(${place.top - area.top}px ${area.right - place.right}px ${area.bottom - place.bottom}px ${place.left - area.left}px)`;
  }

  /** Android's back button closes the screen instead of leaving the page */
  function watchBack() {
    type Watcher = { onclose: () => void; destroy: () => void };
    const { CloseWatcher } = window as unknown as {
      CloseWatcher?: new () => Watcher;
    };
    if (!CloseWatcher) return;
    const watcher = new CloseWatcher();
    watcher.onclose = () => void cancel();
    return watcher;
  }

  function open(node: HTMLElement) {
    screen = node;
    focusedBefore = document.activeElement;
    const watcher = watchBack();
    // Focus on the amount would mark it on a phone, where the keypad types
    const first = withPad
      ? node
      : (node.querySelector<HTMLElement>("#txn-amount") ?? node);
    // The add button is a link: after its navigation SvelteKit moves the focus
    // to the page, or to what is marked with this
    first.autofocus = true;
    first.focus({ preventScroll: true });
    if (form.category_id)
      showWord(
        node.querySelector(".categories :checked")?.parentElement,
        false,
      );

    const place = calm() ? null : startPlace();
    if (place) {
      node
        .animate(
          { clipPath: [clipTo(place), WHOLE] },
          { duration: 450, easing: EXPO },
        )
        .finished.then(
          () => (covered = !closing),
          () => undefined,
        );
      node.firstElementChild?.animate(
        { opacity: [0, 1] },
        { duration: 200, delay: 220, fill: "backwards" },
      );
    } else covered = true;

    return { destroy: () => watcher?.destroy() };
  }

  /** Tab stays on this screen */
  function keepFocus(event: KeyboardEvent) {
    const stops = [
      ...screen.querySelectorAll<HTMLInputElement | HTMLButtonElement>(
        "input:not([type=radio]), input:checked, button",
      ),
    ].filter((stop) => !stop.disabled);
    const [first, last] = [stops[0], stops[stops.length - 1]];
    const at = document.activeElement;
    if (event.shiftKey ? at === first || at === screen : at === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  /** From the right column to a date in the calendar */
  function flyTo(place: DOMRect) {
    const from = screen.getBoundingClientRect();
    return `translate(${place.left - from.left}px, ${place.top - from.top}px) scale(${place.width / from.width}, ${place.height / from.height})`;
  }

  /** Shrinks into a place, then closes. Without one it closes at once. */
  async function leave(
    find: () => Place | Promise<Place>,
    duration: number,
    fly = false,
  ) {
    if (closing) return;
    closing = true;
    covered = false;
    const place = await find();
    if (place && !calm()) {
      screen.firstElementChild?.animate(
        { opacity: [1, 0] },
        { duration: 120, fill: "forwards" },
      );
      await screen
        .animate(
          fly
            ? { transform: ["none", flyTo(place)] }
            : { clipPath: [WHOLE, clipTo(place)] },
          { duration, easing: fly ? FLIGHT : EXPO, fill: "forwards" },
        )
        .finished.catch(() => undefined);
    }
    closing = false;
    isOpen = false;
    dispatch("close");
    // What it covered cannot take the focus before it is gone
    await tick();
    if (focusedBefore instanceof HTMLElement)
      focusedBefore.focus({ preventScroll: true });
  }

  const cancel = () => leave(startPlace, 350);

  /* ---- deleting, where the row is covered ---- */

  let asking = false;
  let remove: HTMLButtonElement | undefined;

  async function keep() {
    asking = false;
    await tick();
    remove?.focus({ preventScroll: true });
  }

  function confirmDelete() {
    dispatch("delete", transaction?.id);
    void cancel();
  }

  /* ---- saving ---- */

  $: saveLabel = !form.amount
    ? "Enter an amount"
    : isOffline
      ? "Save on this device"
      : transaction
        ? "Save changes"
        : "Save";

  let note: HTMLInputElement;

  /** The server wants a description, so an empty one takes the category's name */
  function descriptionOrName() {
    const written = form.description.trim();
    if (written) return written;
    const category = categories.find((cat) => cat.id === form.category_id);
    if (category && category.name.length >= 3) return category.name;
    return form.type === "income" ? "Income" : "Expense";
  }

  async function handleSubmit() {
    if (!user || closing || !form.amount) return;

    const description = descriptionOrName();
    if (description.length < 3) {
      note.setCustomValidity("Write at least 3 characters, or leave it empty.");
      note.reportValidity();
      return;
    }

    // Read before the first await: by the time a request fails, the parent has
    // already cleared the transaction prop on close
    const isEdit = !!transaction?.id;
    const optimisticId = transaction?.id || `temp-${Date.now()}`;
    // Failed responses are queued with this key, so a replay is deduped by the API
    const idempotencyKey = generateIdempotencyKey();
    const action = isEdit ? "update" : "create";
    let handled = false;

    try {
      const transactionData: Record<string, string | number | undefined> = {
        ...form,
        description,
        amount: Number(form.amount),
        user_id: user.id,
      };

      // Include ID for updates
      if (isEdit && transaction) {
        transactionData.id = transaction.id;
      }

      // Optimistic UI - dispatch immediately with proper ID
      const optimisticData = {
        ...transactionData,
        id: optimisticId,
        categories: form.category_id
          ? categories.find((c) => c.id === form.category_id)
          : null,
      };
      dispatch("success", optimisticData);
      // A new one lands on its date, an edited one goes back to its row. Beside
      // the calendar both land on the date.
      const day = form.txn_date;
      const onDate = beside || !isEdit;
      void leave(
        onDate ? async () => (await placeOf(day)) ?? startPlace() : startPlace,
        beside ? 460 : onDate ? 550 : 350,
        beside,
      );

      if (isOffline) {
        // Queue for offline sync
        await queueTransaction(action, transactionData, idempotencyKey);
        toast.success("Saved on this device");
        handled = true;
        return;
      }

      // Online - save to API in background
      const { token, unreachable } = await getAccessToken();

      if (!token) {
        // The session could not be refreshed for a network reason: queue it
        if (unreachable) {
          await queueTransaction(
            action,
            transactionData,
            idempotencyKey,
            "network",
          );
          toast.success("Saved on this device");
          handled = true;
          return;
        }
        throw new Error("Authentication required");
      }

      const method = isEdit ? "PUT" : "POST";

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);

      let response: Response;
      try {
        response = await fetch("/api/transactions", {
          method,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": idempotencyKey,
            "Cache-Control": "no-cache",
          },
          body: JSON.stringify(transactionData),
          signal: controller.signal,
        });
      } catch {
        // No answer (dropped connection or timeout). The request may still have
        // reached the server, so the queued replay reuses the same key.
        clearTimeout(timeoutId);
        await queueTransaction(
          action,
          transactionData,
          idempotencyKey,
          "network",
        );
        toast.success("Saved on this device");
        handled = true;
        return;
      }

      clearTimeout(timeoutId);

      // Gateway errors: the gateway answered without the app's result (504 may still have run).
      // The replay reuses the same key, so a save that did land is not stored twice.
      if ([502, 503, 504].includes(response.status)) {
        await queueTransaction(
          action,
          transactionData,
          idempotencyKey,
          "network",
        );
        toast.success("Saved on this device");
        handled = true;
        return;
      }

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || `HTTP ${response.status}`);
      }

      const result = await response.json();

      // Success - update with real data
      await clearTransactionCache();
      window.dispatchEvent(
        new CustomEvent("transactionUpdated", { detail: result.data }),
      );
    } catch (error) {
      console.error("Transaction save failed:", error);
      // Server rejected it (or no session): take the optimistic row back out
      if (!handled) dispatch("failed", { id: optimisticId, isEdit });

      toast.error(
        `Failed to save: ${error instanceof Error ? error.message : "Unknown error"}`,
      );
    }
  }
</script>

<svelte:window on:keydown={handleKeydown} />

{#if isOpen}
  <div
    use:open
    class="screen"
    class:beside
    role="dialog"
    aria-modal={beside ? undefined : "true"}
    aria-labelledby="txn-form-title"
    data-page={covered && !beside ? "blue" : undefined}
    tabindex="-1"
  >
    <form class:with-pad={withPad} on:submit|preventDefault={handleSubmit}>
      <h2 id="txn-form-title" class="sr-only">
        {transaction ? "Edit transaction" : "Add transaction"}
      </h2>

      <div class="top">
        <div class="types" role="radiogroup" aria-label="Type">
          {#each TYPES as [value, name] (value)}
            <label class="word"
              ><input
                type="radio"
                name="txn-type"
                {value}
                bind:group={form.type}
                on:change={changeType}
              />{name}</label
            >
          {/each}
        </div>
        {#if beside && !withPad}<kbd>Esc</kbd>{/if}
        <button type="button" class="icon" aria-label="Close" on:click={cancel}
          ><svg viewBox="0 0 24 24" aria-hidden="true"
            ><path d="m4 4 16 16M20 4 4 20" /></svg
          ></button
        >
      </div>

      <div class="amount" bind:clientWidth={width} bind:clientHeight={height}>
        <div bind:this={digits} class="digits" aria-hidden="true">
          <span style={digitStyle}>{shown}</span>
        </div>
        <span class="sr-only" aria-live="polite">Rp {shown}</span>
        <input
          id="txn-amount"
          type="text"
          inputmode={withPad ? "none" : "numeric"}
          autocomplete="off"
          aria-label="Amount in rupiah"
          value={form.amount}
          on:input={typeAmount}
        />
      </div>

      <div class="details">
        <div class="categories" role="radiogroup" aria-label="Category">
          {#each choices as category (category.id)}
            <label class="word"
              ><input
                type="radio"
                name="txn-category"
                value={category.id}
                bind:group={form.category_id}
                on:change={(e) => showWord(e.currentTarget.parentElement)}
              />{category.name}</label
            >
          {/each}
          <label class="word"
            ><input
              type="radio"
              name="txn-category"
              value=""
              bind:group={form.category_id}
              on:change={(e) => showWord(e.currentTarget.parentElement)}
            />No category</label
          >
        </div>

        <input
          bind:this={note}
          bind:value={form.description}
          id="txn-description"
          type="text"
          maxlength="500"
          placeholder="What was it?"
          aria-label="Description"
          autocomplete="off"
          enterkeyhint="done"
          on:input={() => note.setCustomValidity("")}
        />

        <div class="when">
          <div class="pick">
            <span>{describeDate(form.txn_date)}</span>
            <input
              id="txn-date"
              type="date"
              value={form.txn_date}
              min="2000-01-01"
              aria-label="Date"
              on:click={showDatePicker}
              on:change={pickDate}
            />
          </div>
          <button
            type="button"
            class="icon"
            aria-label="Day before"
            on:click={() => moveDate(-1)}
            ><svg viewBox="0 0 24 24" aria-hidden="true"
              ><path d="m15 5-7 7 7 7" /></svg
            ></button
          >
          <button
            type="button"
            class="icon"
            aria-label="Day after"
            on:click={() => moveDate(1)}
            ><svg viewBox="0 0 24 24" aria-hidden="true"
              ><path d="m9 5 7 7-7 7" /></svg
            ></button
          >
        </div>
        {#if beside}
          <p class="hint">Or pick a day in the calendar.</p>
          {#if transaction}
            <div class="remove">
              {#if asking}
                <ConfirmDelete
                  what={transaction.description || "this transaction"}
                  on:yes={confirmDelete}
                  on:no={keep}
                />
              {:else}
                <button
                  type="button"
                  bind:this={remove}
                  on:click={() => (asking = true)}>Delete</button
                >
              {/if}
            </div>
          {/if}
        {/if}
      </div>

      <div class="end">
        {#if withPad}
          <div class="pad">
            {#each KEYS as key (key)}
              <button type="button" on:click={() => press(key)}>{key}</button>
            {/each}
            <button
              type="button"
              aria-label="Delete last digit"
              on:click={erase}
              ><svg viewBox="0 0 34 26" aria-hidden="true"
                ><path d="M11 3h20v20H11L3 13zM17 9l8 8M25 9l-8 8" /></svg
              ></button
            >
          </div>
        {/if}
        <button type="submit" class="save" disabled={!form.amount}
          >{saveLabel}{#if beside && !withPad && form.amount}<kbd>Enter</kbd
            >{/if}</button
        >
      </div>
    </form>
  </div>
{/if}

<style>
  /* Above the tab bar, which comes earlier in the page, and under the toasts */
  .screen {
    position: fixed;
    inset: 0;
    z-index: 50;
    overflow: hidden auto;
    overscroll-behavior: contain;
    outline: none;
    background: var(--color-primary);
    color: #fff;
  }

  .screen :focus-visible {
    outline: 2px solid #fff;
    outline-offset: -2px;
  }

  form {
    --g: 16px;
    display: grid;
    height: 100%;
    grid-template:
      "top" 56px
      "amount" clamp(72px, 20dvh, 240px)
      "details" auto
      "end" minmax(244px, 1fr) / minmax(0, 1fr);
    padding-top: env(safe-area-inset-top, 0px);
  }

  .top {
    display: flex;
    grid-area: top;
    align-items: center;
    justify-content: space-between;
    padding: 0 4px 0 var(--g);
  }

  .types,
  .categories {
    display: flex;
    gap: 20px;
  }

  /* Chosen words are set wide and heavy, the others narrow */
  .word {
    position: relative;
    display: flex;
    height: 44px;
    flex: none;
    align-items: center;
    font-family: var(--font-display);
    font-size: 18px;
    font-variation-settings:
      "wdth" 75,
      "wght" 450;
    white-space: nowrap;
    text-rendering: geometricPrecision;
    transition: font-variation-settings 0.25s cubic-bezier(0.2, 0.9, 0.2, 1);
  }

  .word:has(:checked) {
    font-variation-settings:
      "wdth" 125,
      "wght" 850;
  }

  .word:has(:focus-visible) {
    outline: 2px solid #fff;
  }

  .word input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    cursor: pointer;
    opacity: 0;
  }

  .icon {
    display: grid;
    width: 48px;
    height: 48px;
    flex: none;
    place-items: center;
  }

  svg {
    width: 24px;
    height: 24px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.5;
  }

  .amount {
    position: relative;
    grid-area: amount;
    margin: 0 var(--g);
  }

  .digits {
    position: absolute;
    inset: 0;
    /* The last figure can stand a pixel past the box */
    clip-path: inset(0 -8px);
    transform-origin: 50% 100%;
  }

  .digits span {
    position: absolute;
    /* Round figures stand 1% past the flat ones, above and below */
    top: 2px;
    left: 0;
    font-family: var(--font-display);
    font-kerning: none;
    line-height: 1;
    white-space: pre;
    transform-origin: 0 0;
  }

  /* The real field lies over the figure: it takes typing, pasting and focus */
  .amount input {
    position: absolute;
    inset: 0;
    width: 100%;
    cursor: text;
    opacity: 0;
  }

  .amount:has(:focus-visible)::after {
    position: absolute;
    inset: auto 0 -8px;
    height: 2px;
    background: #fff;
    content: "";
  }

  .details {
    grid-area: details;
  }

  .categories {
    margin-top: 10px;
    padding: 0 var(--g);
    overflow-x: auto;
    scrollbar-width: none;
  }

  #txn-description {
    display: block;
    width: calc(100% - 2 * var(--g));
    height: 48px;
    margin: 0 var(--g);
    border-bottom: 1px solid #fff;
    border-radius: 0;
    background: transparent;
    color: #fff;
  }

  #txn-description:focus-visible {
    outline: none;
    box-shadow: 0 1px 0 #fff;
  }

  #txn-description::placeholder {
    color: color-mix(in srgb, #fff 80%, var(--color-primary));
    opacity: 1;
  }

  .when {
    display: flex;
    height: 48px;
    align-items: center;
    padding: 0 4px 0 var(--g);
  }

  /* The native date field, laid over the date so a tap opens its picker */
  .pick {
    position: relative;
    display: flex;
    min-width: 0;
    height: 44px;
    flex: 1;
    align-items: center;
  }

  .pick span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pick input {
    position: absolute;
    inset: 0;
    width: 100%;
    cursor: pointer;
    opacity: 0;
  }

  .pick:has(:focus-visible) {
    outline: 2px solid #fff;
  }

  .end {
    display: flex;
    grid-area: end;
    flex-direction: column;
    justify-content: flex-end;
  }

  .pad {
    display: grid;
    min-height: 176px;
    flex: 1;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .pad button {
    display: grid;
    place-items: center;
    font-family: var(--font-display);
    font-size: clamp(28px, 5dvh, 42px) !important;
    font-variation-settings:
      "wdth" 110,
      "wght" 600;
    line-height: 1;
    touch-action: manipulation;
    user-select: none;
    -webkit-tap-highlight-color: transparent;
    -webkit-user-select: none;
  }

  .pad button:active {
    background: #fff;
    color: var(--color-primary);
  }

  .pad svg {
    width: 34px;
    height: 26px;
    stroke-width: 3;
  }

  .save {
    position: sticky;
    bottom: 0;
    height: calc(68px + env(safe-area-inset-bottom, 0px));
    flex: none;
    padding: 0 16px env(safe-area-inset-bottom, 0px);
    background: #000;
    color: #fff;
    font-family: var(--font-display);
    font-size: 22px !important;
    font-variation-settings:
      "wdth" 125,
      "wght" 850;
    text-align: left;
    white-space: nowrap;
  }

  .save:disabled {
    color: var(--color-ink-2);
    font-variation-settings:
      "wdth" 80,
      "wght" 450;
  }

  /* Galaxy Fold cover (280px) */
  @media (width <= 20rem) {
    .save {
      font-size: 20px !important;
      font-variation-settings:
        "wdth" 90,
        "wght" 850;
    }
  }

  /* Wider than high: the keypad stands beside the fields */
  @media (orientation: landscape) {
    .with-pad {
      grid-template:
        "top end" 56px
        "amount end" minmax(72px, 320px)
        "details end" auto
        ". end" minmax(0, 1fr) / minmax(0, 1fr) minmax(0, 1fr);
    }
  }

  @media (width >= 40rem) {
    form {
      --g: 24px;
    }
  }

  form:not(.with-pad) {
    grid-template-rows: 56px clamp(72px, 20dvh, 240px) auto minmax(68px, 1fr);
  }

  form:not(.with-pad) .categories {
    flex-wrap: wrap;
    row-gap: 0;
  }

  /* The right column of a wide screen */
  .beside {
    left: auto;
    width: var(--aside);
    transform-origin: 0 0;
    scrollbar-color: #fff transparent;
    scrollbar-width: thin;
  }

  .beside form {
    --g: var(--gutter);
    grid-template:
      "top" var(--bar)
      "amount" clamp(72px, 20dvh, 240px)
      "details" auto
      "end" minmax(244px, 1fr) / minmax(0, 1fr);
    padding-top: 0;
  }

  .beside form:not(.with-pad) {
    grid-template-rows:
      var(--bar) clamp(96px, calc(100dvh - var(--bar) - 480px), 34dvh)
      auto minmax(auto, 1fr);
  }

  /* The cross and the arrows end where the other lines end */
  .beside .top {
    padding-right: calc(var(--g) - 12px);
  }

  .beside .when {
    padding-right: calc(var(--g) - 18px);
  }

  kbd {
    font-family: var(--font-sans);
    font-size: 13px;
    font-variation-settings: normal;
    font-weight: 400;
  }

  .top kbd {
    margin-left: auto;
  }

  .hint {
    padding: 0 var(--g);
    color: color-mix(in srgb, #fff 80%, var(--color-primary));
    font-size: 14px;
  }

  .remove {
    --ask: #fff;
    display: grid;
    min-height: 52px;
    margin: 12px var(--g) 0;
    align-items: center;
    justify-items: start;
  }

  .remove :global(.ask) {
    width: 100%;
  }

  .remove > button {
    min-height: 44px;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
  }

  .beside .save {
    display: flex;
    height: clamp(68px, 10dvh, 104px);
    align-items: center;
    justify-content: space-between;
    padding: 0 var(--g);
  }

  .beside .save:not(:disabled):hover {
    background: var(--color-rule);
  }
</style>
