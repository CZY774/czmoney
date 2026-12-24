<script lang="ts">
  import { onMount, tick } from "svelte";
  import { slide } from "svelte/transition";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import BigFigure from "$lib/components/BigFigure.svelte";
  import KeepSpend from "$lib/components/KeepSpend.svelte";
  import PageFrame from "$lib/components/PageFrame.svelte";
  import {
    fetchProfile,
    fetchSnapshots,
    profileOf,
    storeSettings,
    type Profile,
    type Settings,
    type Snapshot,
  } from "$lib/services/pageData";
  import { getSignedInUser, signOut, supabase } from "$lib/services/supabase";
  import {
    clearTransactionCache,
    discardPendingTransaction,
    getSyncStatus,
    listPendingTransactions,
    retryPendingTransaction,
    syncPendingTransactions,
    type PendingItem,
  } from "$lib/services/sync";
  import { readPageCache } from "$lib/stores/pageCache";
  import { toast } from "$lib/stores/toast";
  import { digits, typedAmount } from "$lib/utils/amount";
  import { displayFontReady, fitStyle } from "$lib/utils/elasticType";
  import { localDateString } from "$lib/utils/localDate";

  const now = new Date();
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthName = now.toLocaleDateString("en-US", { month: "long" });
  const MAX_DIGITS = 12;
  const SEND_TIMEOUT_MS = 15000;

  let user: { id: string; email?: string } | null = null;
  let offline = false;
  let loading = true;
  let innerWidth = 0;
  $: wide = innerWidth >= 1024;
  // Nothing before this device was read: it takes a moment
  let deviceRead = false;

  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  onMount(() => {
    let disposed = false;
    const online = () => {
      offline = false;
      void readQueue();
      void loadProfile();
      void loadSnapshots();
    };
    const goneOffline = () => (offline = true);
    const queueChanged = () => void readQueue();

    async function initialize() {
      offline = !navigator.onLine;
      const signedIn = await getSignedInUser();
      if (disposed) return;
      if (!signedIn) {
        goto(resolve("/auth/login"));
        return;
      }
      user = signedIn;

      // The queue is on this device too, so everything is there at the first paint
      const [stored] = await Promise.all([
        readPageCache<Settings>(user.id, "settings"),
        readQueue(),
        // For storeSettings, which changes them too
        readPageCache(user.id, "targets"),
      ]);
      if (disposed) return;
      if (stored) {
        saved = profileOf(stored.profile);
        shown = { ...saved };
        snapshots = stored.snapshots;
        profileLoaded = snapshotsLoaded = true;
      }
      deviceRead = true;
      await Promise.all([loadProfile(), loadSnapshots()]);
      loading = false;
    }

    void displayFontReady().then(() => (fontReady = true));
    window.addEventListener("online", online);
    window.addEventListener("offline", goneOffline);
    window.addEventListener("syncStatusChanged", queueChanged);
    void initialize();
    return () => {
      disposed = true;
      window.removeEventListener("online", online);
      window.removeEventListener("offline", goneOffline);
      window.removeEventListener("syncStatusChanged", queueChanged);
    };
  });

  function store() {
    if (user && profileLoaded && snapshotsLoaded)
      storeSettings(user.id, { profile: saved, snapshots });
  }

  async function logOut() {
    await signOut();
    goto(resolve("/auth/login"));
  }

  /* ---- income and savings target ---- */

  /** What the server has */
  let saved: Profile = { monthly_income: 0, savings_target: 0 };
  /** What the page shows, also while it is typed or dragged */
  let shown: Profile = { ...saved };
  // False until the server or this device gave an answer, so the page never says
  // that nothing is set when it could not load it
  let profileLoaded = false;
  let sending = false;
  let saves = 0;
  let instant = false;

  $: income = shown.monthly_income;
  $: target = shown.savings_target;
  $: left = income - target;
  $: share = income ? (target / income) * 100 : 0;
  $: percent = target && share < 0.5 ? "<1%" : `${Math.round(share)}%`;

  async function loadProfile() {
    if (!user || !navigator.onLine) return;
    const savesBefore = saves;
    const fresh = await fetchProfile(user.id);
    // An answer from before a change does not undo it
    if (!fresh || sending || saves !== savesBefore) return;
    const untouched = (key: keyof Profile) => shown[key] === saved[key];
    shown = {
      monthly_income: untouched("monthly_income")
        ? fresh.monthly_income
        : shown.monthly_income,
      savings_target: untouched("savings_target")
        ? fresh.savings_target
        : shown.savings_target,
    };
    saved = fresh;
    profileLoaded = true;
    store();
  }

  // One request at a time, always with the latest amounts and only what changed
  async function saveProfile() {
    instant = false;
    if (sending || !user) return;
    sending = true;
    const changes = () =>
      (["monthly_income", "savings_target"] as const).filter(
        (key) => shown[key] !== saved[key],
      );
    for (let keys = changes(); keys.length > 0; keys = changes()) {
      const next = { ...shown };
      const { error } = await supabase
        .from("profiles")
        .upsert({
          id: user.id,
          ...Object.fromEntries(keys.map((key) => [key, next[key] || null])),
        })
        .abortSignal(AbortSignal.timeout(SEND_TIMEOUT_MS));
      if (error) {
        shown = { ...saved };
        toast.error("Failed to save. The amounts are back to what they were.");
        break;
      }
      saved = next;
      saves++;
    }
    sending = false;
    store();
  }

  type FieldEvent = Event & { currentTarget: HTMLInputElement };

  function type(key: keyof Profile, event: FieldEvent) {
    instant = true;
    shown = { ...shown, [key]: typedAmount(event.currentTarget, MAX_DIGITS) };
  }

  let before = 0;

  function move(next: number) {
    // The first move of a drag
    if (!instant) before = target;
    instant = true;
    shown = { ...shown, savings_target: next };
  }

  function moved(dragged: boolean) {
    void saveProfile();
    if (!dragged || before === target) return;
    const last = before;
    toast.info(
      target ? `Keeping Rp ${digits(target)} a month` : "Keeping nothing",
      undefined,
      {
        label: "Undo",
        callback: () => {
          shown = { ...shown, savings_target: last };
          void saveProfile();
        },
      },
    );
  }

  /* ---- invested assets: each record as wide as it is large ---- */

  const TALL = 64;
  const SMALL = 44;

  /** Newest first */
  let snapshots: Snapshot[] = [];
  let snapshotsLoaded = false;
  let reads = 0;
  let width = 0;
  let fontReady = false;
  /** The record being changed: its id, "new", or "" for none */
  let open = "";
  let draft = { amount: 0, as_of: "" };
  let busy = false;
  let addButton: HTMLButtonElement;

  $: largest = Math.max(...snapshots.map((s) => Number(s.amount)), 1);
  $: records = snapshots.map((record, i) => {
    const amount = Number(record.amount);
    const before = snapshots[i + 1];
    const change = before ? amount - Number(before.amount) : null;
    // Never so narrow that it cannot be read
    const wide = width * Math.max(0.3, amount / largest);
    return {
      ...record,
      amount,
      change:
        change === null
          ? "First one"
          : `${change < 0 ? "−" : "+"} ${digits(Math.abs(change))}`,
      style:
        fontReady && width
          ? fitStyle(
              digits(amount),
              i ? 600 : 800,
              wide,
              i ? SMALL : TALL,
              Infinity,
            )
          : "",
    };
  });

  async function loadSnapshots() {
    if (!user || !navigator.onLine) return;
    const turn = ++reads;
    const fresh = await fetchSnapshots(user.id);
    // Another read is on its way
    if (!fresh || turn !== reads) return;
    snapshots = fresh;
    snapshotsLoaded = true;
    store();
  }

  function edit(id: string) {
    const record = snapshots.find((s) => s.id === id);
    draft = record
      ? { amount: Number(record.amount), as_of: record.as_of }
      : { amount: 0, as_of: localDateString() };
    open = open === id ? "" : id;
  }

  const upsertSnapshot = (amount: number, as_of: string) =>
    supabase
      .from("investment_snapshots")
      .upsert(
        { user_id: user!.id, as_of, amount },
        { onConflict: "user_id,as_of" },
      )
      .abortSignal(AbortSignal.timeout(SEND_TIMEOUT_MS));

  const deleteSnapshot = (id: string) =>
    supabase
      .from("investment_snapshots")
      .delete()
      .eq("id", id)
      .abortSignal(AbortSignal.timeout(SEND_TIMEOUT_MS));

  async function saveSnapshot() {
    if (!user || busy) return;
    busy = true;
    const was = snapshots.find((s) => s.id === open);
    let { error } = await upsertSnapshot(draft.amount, draft.as_of);
    // A record is one per date: with another date it is a new one, and the old one goes
    if (!error && was && was.as_of !== draft.as_of)
      ({ error } = await deleteSnapshot(was.id));
    if (error) toast.error("Failed to save the record");
    else open = "";
    await loadSnapshots();
    busy = false;
  }

  async function removeSnapshot(record: Snapshot) {
    if (busy) return;
    busy = true;
    const { error } = await deleteSnapshot(record.id);
    if (error) {
      toast.error("Failed to remove the record");
    } else {
      open = "";
      reads++;
      snapshots = snapshots.filter((s) => s.id !== record.id);
      store();
      toast.info(`${dateOf(record.as_of)} removed`, undefined, {
        label: "Undo",
        callback: async () => {
          const { error } = await upsertSnapshot(record.amount, record.as_of);
          if (error) toast.error("Failed to put the record back");
          await loadSnapshots();
        },
      });
      await tick();
      addButton?.focus({ preventScroll: true });
    }
    busy = false;
  }

  function dateOf(isoDate: string) {
    const [year, month, day] = isoDate.split("-").map(Number);
    return new Date(year, month - 1, day).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  /* ---- transactions that are not sent yet ---- */

  let pending: PendingItem[] = [];
  let lastSync: number | null = null;
  let syncing = false;
  let retrying = "";

  async function readQueue() {
    [pending, { lastSync }] = await Promise.all([
      listPendingTransactions(),
      getSyncStatus(),
    ]);
  }

  const nameOf = ({ action, data }: PendingItem) =>
    action === "delete"
      ? "Delete a transaction"
      : `${action === "update" ? "Edit: " : ""}${data.description || "No description"}`;

  function stateOf({ action, data, retryCount, lastError }: PendingItem) {
    const parts = action === "delete" ? [] : [dateOf(String(data.txn_date))];
    if (retryCount > 0)
      parts.push(
        `Failed ${retryCount} ${retryCount === 1 ? "time" : "times"}${lastError ? ` (${lastError})` : ""}`,
      );
    return parts.join(". ");
  }

  async function syncNow() {
    syncing = true;
    try {
      const { synced, failed, unreachable } = await syncPendingTransactions();
      await readQueue();
      const count = (n: number) =>
        `${n} ${n === 1 ? "transaction" : "transactions"}`;
      if (synced > 0) toast.success(`${count(synced)} synced`);
      else if (failed > 0) toast.error(`Failed to sync ${count(failed)}`);
      else if (unreachable > 0) toast.warning("Server unreachable, retrying");
    } catch (error) {
      toast.error("Sync failed");
      console.error(error);
    } finally {
      syncing = false;
    }
  }

  async function retry(id: string) {
    retrying = id;
    const sent = await retryPendingTransaction(id).catch(() => false);
    if (sent) {
      toast.success("Transaction synced");
      await clearTransactionCache();
    } else {
      toast.error("Still could not sync this transaction");
    }
    retrying = "";
    await readQueue();
  }

  async function discard(item: PendingItem) {
    const userId = user?.id;
    const putBack = await discardPendingTransaction(item.id);
    toast.info(`${nameOf(item)} discarded`, undefined, {
      label: "Undo",
      // The queue belongs to the device: never into the one of another account
      callback: async () => {
        if ((await getSignedInUser())?.id === userId) await putBack();
      },
    });
  }
</script>

<svelte:head>
  <title>Settings - CZmoneY</title>
</svelte:head>

<svelte:window bind:innerWidth />

{#snippet waiting()}
  {#if deviceRead && pending.length > 0}
    <section
      class="waiting"
      aria-labelledby="h-waiting"
      transition:slide={{ duration: calm() ? 0 : 200 }}
    >
      <div class="flex min-h-11 items-center justify-between gap-4">
        <h2 id="h-waiting">{pending.length} not sent yet</h2>
        <button
          type="button"
          class="action"
          disabled={syncing || offline}
          on:click={syncNow}>{syncing ? "Syncing" : "Sync now"}</button
        >
      </div>
      <p class="text-sm text-ink-2">
        {offline
          ? "You are offline. They stay on this device and go out by themselves later."
          : "They stay on this device until they are sent."}
      </p>
      <ul>
        {#each pending as item (item.id)}
          <li class="py-2.5">
            <p class="flex justify-between gap-4">
              <span class="min-w-0 break-words">{nameOf(item)}</span>
              {#if item.action !== "delete"}
                <span class="flex-none">{digits(Number(item.data.amount))}</span
                >
              {/if}
            </p>
            <p class="text-sm break-words text-ink-2">{stateOf(item)}</p>
            <div class="flex gap-6">
              <button
                type="button"
                class="action"
                disabled={offline || retrying === item.id}
                on:click={() => retry(item.id)}>Retry</button
              >
              <button
                type="button"
                class="action"
                on:click={() => discard(item)}>Discard</button
              >
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
{/snippet}

{#snippet editor(record: Snapshot | null)}
  <form
    class="editor"
    transition:slide={{ duration: calm() ? 0 : 200 }}
    on:submit|preventDefault={saveSnapshot}
  >
    <div class="fields">
      <label
        >Worth, in Rp<input
          id="snapshot-amount"
          type="text"
          inputmode="numeric"
          autocomplete="off"
          required
          value={draft.amount ? digits(draft.amount) : ""}
          disabled={offline}
          on:input={(e) =>
            (draft.amount = typedAmount(e.currentTarget, MAX_DIGITS))}
        /></label
      >
      <label
        >On<input
          id="snapshot-date"
          type="date"
          required
          bind:value={draft.as_of}
          disabled={offline}
        /></label
      >
    </div>
    <div class="flex gap-6 pt-2">
      <button class="action" disabled={offline || busy}
        >{busy ? "Saving" : "Save"}</button
      >
      {#if record}
        <button
          type="button"
          class="action"
          disabled={offline || busy}
          aria-label="Remove {dateOf(record.as_of)}"
          on:click={() => removeSnapshot(record)}>Remove</button
        >
      {:else}
        <button type="button" class="action" on:click={() => (open = "")}
          >Cancel</button
        >
      {/if}
    </div>
  </form>
{/snippet}

<PageFrame labelledby="h-settings">
  <div class="who">
    <h1 id="h-settings">Settings</h1>
    <button type="button" class="action" on:click={logOut}>Log out</button>
    <p class="caption truncate">{user?.email ?? ""}</p>
  </div>

  <!-- Beside the figure there is no room above it -->
  {#if !wide}{@render waiting()}{/if}

  {#if !profileLoaded && !loading}
    <p class="max-w-prose py-10 text-ink-2">
      Couldn't load your income and target. Check your connection.
    </p>
  {:else if deviceRead}
    {#if !profileLoaded || saved.monthly_income > 0}
      <p class="caption pt-3 wide:pt-0">To spend each month, in Rp</p>
      <BigFigure
        class="mt-1 mb-2 h-[clamp(72px,12.3dvh,104px)] md:h-36 wide:h-[clamp(104px,21.5dvh,270px)]"
        value={profileLoaded ? digits(Math.max(0, left)) : ""}
        spoken={profileLoaded ? `Rp ${digits(Math.max(0, left))}` : "Loading"}
        {instant}
      />
      <p class="caption">
        {#if !profileLoaded}
          &nbsp;
        {:else if left < 0}
          You want to keep more than comes in.
        {:else}
          Rp {digits(left / lastDay)} a day in {monthName}
        {/if}
      </p>
      <KeepSpend
        {income}
        {target}
        disabled={offline || !profileLoaded}
        on:move={({ detail }) => move(detail)}
        on:done={({ detail }) => moved(detail)}
      />
      <p class="line">
        <span class="text-foreground"
          >{target ? `Keep ${digits(target)}` : "Keeping nothing yet"}</span
        >
        <span>{percent} of {digits(income)}</span>
      </p>
    {:else}
      <p class="say">
        What comes in each month? Reports then shows how fast it goes, and what
        is left to keep.
      </p>
    {/if}

    {#if profileLoaded}
      <div class="fields">
        <label
          >Comes in each month<input
            id="monthly-income"
            type="text"
            inputmode="numeric"
            autocomplete="off"
            value={income ? digits(income) : ""}
            disabled={offline}
            on:input={(e) => type("monthly_income", e)}
            on:change={() => saveProfile()}
          /></label
        >
        <label
          >Keep each month<input
            id="savings-target"
            type="text"
            inputmode="numeric"
            autocomplete="off"
            value={target ? digits(target) : ""}
            disabled={offline}
            on:input={(e) => type("savings_target", e)}
            on:change={() => saveProfile()}
          /></label
        >
      </div>
      <p class="pt-3 text-sm text-ink-2">
        {#if offline}
          Changing these needs a connection.
        {:else if saved.monthly_income > 0}
          Drag the line between the words, or type. It is saved when you let go.
        {/if}
      </p>
    {/if}
  {/if}

  <svelte:fragment slot="side">
    {#if wide}{@render waiting()}{/if}
    <section class="pt-12 wide:pt-2" aria-labelledby="h-invested">
      <div class="flex min-h-11 items-center justify-between gap-4">
        <h2 id="h-invested">Invested</h2>
        {#if snapshotsLoaded}
          <button
            type="button"
            class="action"
            bind:this={addButton}
            disabled={offline}
            aria-expanded={open === "new"}
            on:click={() => edit("new")}>Add</button
          >
        {/if}
      </div>

      {#if snapshotsLoaded}
        {#if open === "new"}{@render editor(null)}{/if}
        <ul bind:clientWidth={width}>
          {#each records as record, i (record.id)}
            <li>
              <button
                type="button"
                class="record"
                aria-expanded={open === record.id}
                aria-label="Rp {digits(record.amount)} on {dateOf(
                  record.as_of,
                )}"
                on:click={() => edit(record.id)}
              >
                <span
                  class="amount"
                  class:latest={i === 0}
                  style:height="{i ? SMALL : TALL}px"
                  ><b style={record.style}>{digits(record.amount)}</b></span
                >
                <span class="line">
                  <span class="text-foreground">{dateOf(record.as_of)}</span>
                  <span>{record.change}</span>
                </span>
              </button>
              {#if open === record.id}{@render editor(record)}{/if}
            </li>
          {:else}
            <li class="caption">Nothing written down yet.</li>
          {/each}
        </ul>
      {:else if !loading}
        <p class="caption">
          Couldn't load your investments. Check your connection.
        </p>
      {/if}
      <p class="max-w-prose pt-3 text-sm text-ink-2">
        Write down what your investments are worth now and then. Reports holds
        the latest against 25 times what you spend in a year.
      </p>
      {#if deviceRead && pending.length === 0}
        <p class="pt-10 text-sm text-ink-2">
          {#if offline}
            You are offline. What you add stays on this device until it can be
            sent.
          {:else}
            Every transaction is sent.{lastSync
              ? ` The last one that had to wait went out on ${new Date(
                  lastSync,
                ).toLocaleString("en-GB", {
                  day: "numeric",
                  month: "long",
                  hour: "2-digit",
                  minute: "2-digit",
                })}.`
              : ""}
          {/if}
        </p>
      {/if}
    </section>
  </svelte:fragment>
</PageFrame>

<style>
  h1,
  h2 {
    font-size: 20px;
    font-weight: 600;
    line-height: 1.2;
  }

  .caption {
    min-height: 24px;
    color: var(--color-ink-2);
    font-size: 15px;
  }

  .say {
    padding: 12px 0 8px;
    font-size: 20px;
    line-height: 1.35;
    text-wrap: pretty;
  }

  .who {
    display: grid;
    min-width: 0;
    min-height: 44px;
    align-items: center;
    column-gap: 16px;
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .who p {
    grid-column: 1 / -1;
  }

  @media (width >= 64rem) {
    .who {
      grid-template-columns: auto minmax(0, 1fr) auto;
    }

    .who p {
      grid-area: 1 / 2;
    }

    .who button {
      grid-area: 1 / 3;
    }
  }

  .waiting {
    padding: 12px 0 20px;
  }

  /* A shape next to the words, as in the header */
  .waiting h2::before {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: 9px;
    background: var(--color-warning);
    clip-path: polygon(50% 4%, 100% 96%, 0 96%);
    content: "";
  }

  .line {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    color: var(--color-ink-2);
    font-size: 15px;
    white-space: nowrap;
  }

  .fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: end;
    gap: 16px;
    padding-top: 20px;
  }

  label {
    color: var(--color-ink-2);
    font-size: 14px;
  }

  label input {
    display: block;
    width: 100%;
    height: 44px;
    border-bottom: 1px solid var(--color-rule-strong);
    border-radius: 0;
    background: var(--color-background);
    color: var(--color-foreground);
    font-size: 16px;
  }

  .record {
    display: block;
    width: 100%;
    padding: 10px 0 12px;
    text-align: left;
  }

  .amount {
    position: relative;
    display: block;
    margin-bottom: 8px;
    color: var(--color-spent);
  }

  .amount.latest {
    color: var(--color-foreground);
  }

  .amount b {
    position: absolute;
    top: 0;
    left: 0;
    font-family: var(--font-display);
    font-kerning: none;
    line-height: 1;
    white-space: pre;
    transform-origin: 0 0;
  }

  .amount b:not([style*="font"]) {
    visibility: hidden;
  }

  .editor {
    padding-bottom: 20px;
  }

  .editor .fields {
    padding-top: 0;
  }

  .action {
    min-height: 44px;
    flex: none;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
  }

  input:disabled,
  .action:disabled {
    opacity: 0.4;
    cursor: default;
  }

  /* Galaxy Fold cover (280px) */
  @media (width <= 20rem) {
    .caption,
    .line {
      font-size: 12px;
    }

    .fields {
      gap: 12px;
    }
  }
</style>
