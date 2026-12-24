<script lang="ts">
  import { createEventDispatcher, tick } from "svelte";
  import ConfirmDelete from "$lib/components/ConfirmDelete.svelte";
  import Skeleton from "$lib/components/Skeleton.svelte";
  import type { MonthRow } from "$lib/services/monthData";

  // The transactions of one month grouped by day, or of one day. Tapping a row
  // shows its category and actions.
  export let rows: MonthRow[];
  /** Day number, 0 for the whole month */
  export let day = 0;
  /** The day whose rows stay in the light, 0 for none */
  export let lit = 0;
  /** Say which key goes to the search */
  export let keyboard = false;
  export let loading = false;
  /** A row opens the form at once instead of showing its actions */
  export let direct = false;
  /** Category names by id */
  export let categoryNames: Map<string, string>;
  /** Stays the same when a new row gets its server id */
  export let keyOf: (row: MonthRow) => string;
  /** Rows just added or edited, by key */
  export let fresh: Map<string, "new" | "edit">;

  const dispatch = createEventDispatcher<{
    /** `from` is what the form grows out of */
    add: { from: Element };
    edit: { row: MonthRow; from: Element | null };
    delete: MonthRow;
    /** The mouse is on the rows of this day, 0 when it leaves them */
    point: number;
  }>();

  let search = "";
  // "" for all, "type:expense" or "category:Food"
  let only = "";
  let openKey = "";
  // The open row asks whether it may go
  let asking = false;

  /** A row that is still on its way cannot be edited yet */
  const editable = (row: MonthRow) => !row.saving && !row.notSynced;

  function open(row: MonthRow, key: string, button: HTMLElement) {
    if (direct && editable(row)) {
      openKey = "";
      dispatch("edit", { row, from: button.closest("li") });
    } else toggle(key);
  }

  function toggle(key: string) {
    openKey = openKey === key ? "" : key;
    asking = false;
  }

  function remove(row: MonthRow) {
    // A delete the server rejects brings the row back
    asking = false;
    dispatch("delete", row);
  }

  /** Back to Edit and Delete, with the focus where it was */
  async function keep(from: EventTarget | null) {
    const item = (from as Element | null)?.closest("li");
    asking = false;
    await tick();
    item
      ?.querySelector<HTMLElement>("[data-delete]")
      ?.focus({ preventScroll: true });
  }

  // A row just saved has an id but no joined name yet
  const categoryOf = (row: MonthRow, names: Map<string, string>) =>
    names.get(row.category_id ?? "") ?? row.categories?.name ?? "No Category";

  $: categories = [
    ...new Set([
      ...rows.map((row) => categoryOf(row, categoryNames)),
      ...(only.startsWith("category:") ? [only.slice(9)] : []),
    ]),
  ].sort((a, b) => a.localeCompare(b));

  $: filtering = !day && (search.trim() !== "" || only !== "");
  $: wanted = search.trim().toLowerCase();
  $: shown = rows.filter((row) => {
    if (day) return Number(row.txn_date.slice(8, 10)) === day;
    const category = categoryOf(row, categoryNames);
    if (only && only !== `type:${row.type}` && only !== `category:${category}`)
      return false;
    return `${row.description ?? ""} ${category}`
      .toLowerCase()
      .includes(wanted);
  });
  $: groups = shown.reduce<Array<[string, MonthRow[]]>>((all, row) => {
    const last = all[all.length - 1];
    if (last?.[0] === row.txn_date) last[1].push(row);
    else all.push([row.txn_date, [row]]);
    return all;
  }, []);

  const dayOf = (key: string) => Number(key.slice(8, 10));

  /** What a day with several expenses cost */
  function costOf(items: MonthRow[]) {
    const spent = items.filter((row) => row.type === "expense");
    return spent.length > 1
      ? digits(spent.reduce((sum, row) => sum + row.amount, 0))
      : "";
  }

  function onPointerEnter(event: PointerEvent, date: string) {
    if (event.pointerType === "mouse") dispatch("point", dayOf(date));
  }

  const dayName = (key: string) =>
    new Date(`${key}T00:00:00`).toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
    });

  const digits = (amount: number) =>
    new Intl.NumberFormat("id-ID").format(amount);
</script>

<section aria-label="Transactions">
  {#if !day}
    <div
      class="z-10 grid grid-cols-[minmax(0,1fr)_minmax(0,9rem)] gap-x-4 bg-background wide:sticky wide:top-0"
    >
      <input
        id="month-search"
        type="search"
        bind:value={search}
        placeholder={keyboard ? "Search  /" : "Search"}
        aria-label="Search this month"
        aria-keyshortcuts="/"
        autocomplete="off"
        class="field"
      />
      <select
        id="month-filter"
        bind:value={only}
        aria-label="Show"
        class="field"
      >
        <option value="">Everything</option>
        <option value="type:expense">Expenses</option>
        <option value="type:income">Income</option>
        {#if categories.length > 0}
          <optgroup label="Category">
            {#each categories as name (name)}
              <option value="category:{name}">{name}</option>
            {/each}
          </optgroup>
        {/if}
      </select>
    </div>
  {/if}

  {#if loading}
    <div class="pt-6"><Skeleton type="list" count={5} /></div>
  {:else}
    {#if filtering && shown.length > 0}
      <!-- prettier-ignore -->
      <p class="pt-4 text-sm text-ink-2">{shown.length} of {rows.length} {rows.length === 1 ? "transaction" : "transactions"}</p>
    {/if}

    {#each groups as [date, items] (date)}
      {#if !day}
        <h3
          class="flex justify-between pt-6 pb-1 text-sm text-ink-3"
          class:dim={lit && lit !== dayOf(date)}
          data-day={dayOf(date)}
        >
          {dayName(date)}
          <span class="hidden wide:inline">{costOf(items)}</span>
        </h3>
      {/if}
      <ul
        class:pt-4={day}
        class:dim={!day && lit && lit !== dayOf(date)}
        on:pointerenter={(event) => onPointerEnter(event, date)}
        on:pointerleave={() => dispatch("point", 0)}
      >
        {#each items as row (keyOf(row))}
          {@const key = keyOf(row)}
          {@const isOpen = openKey === key}
          <li
            class:fresh={fresh.has(key)}
            class:added={fresh.get(key) === "new"}
          >
            <button
              type="button"
              aria-expanded={direct && editable(row) ? undefined : isOpen}
              on:click={(e) => open(row, key, e.currentTarget)}
              class="flex min-h-11 w-full items-baseline gap-4 py-2.5 text-left"
            >
              <span
                class="min-w-0 flex-1 {isOpen
                  ? 'break-words'
                  : 'truncate wide:break-words wide:whitespace-normal'}"
                >{row.description || "No description"}</span
              >
              {#if row.notSynced}
                <span class="flex-none text-sm text-ink-3">Not synced</span>
              {/if}
              <span
                class="amt flex-none {row.type === 'income'
                  ? 'text-blue-text'
                  : ''}"
                >{row.type === "income" ? "+ " : ""}{digits(row.amount)}</span
              >
            </button>
            {#if isOpen && asking}
              <div class="pb-2">
                <ConfirmDelete
                  what={row.description || "this transaction"}
                  on:yes={() => remove(row)}
                  on:no={() => keep(document.activeElement)}
                />
              </div>
            {:else if isOpen}
              <div class="flex items-center gap-6 pb-2 text-ink-2">
                <span class="min-w-0 flex-1 truncate"
                  >{categoryOf(row, categoryNames)}</span
                >
                {#if row.saving}
                  <span class="flex min-h-11 items-center">Saving</span>
                {:else if !row.notSynced}
                  <button
                    type="button"
                    class="action"
                    on:click={(e) =>
                      dispatch("edit", {
                        row,
                        from: e.currentTarget.closest("li"),
                      })}>Edit</button
                  >
                  <button
                    type="button"
                    class="action"
                    data-delete
                    on:click={() => (asking = true)}>Delete</button
                  >
                {/if}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {:else}
      <p class="pt-8 text-ink-3">
        {#if day}
          No transactions on this day.
        {:else if filtering}
          Nothing matches.
        {:else}
          No transactions this month.
        {/if}
      </p>
      {#if !filtering && !day}
        <button
          type="button"
          class="action"
          on:click={(e) => dispatch("add", { from: e.currentTarget })}
          >Add a transaction</button
        >
      {/if}
    {/each}
  {/if}
</section>

<style>
  .field {
    width: 100%;
    height: 52px;
    border-bottom: 1px solid var(--color-rule-strong);
    border-radius: 0;
    background: var(--color-background);
    color: var(--color-foreground);
    outline-offset: -2px;
  }

  .field::placeholder {
    color: var(--color-ink-3);
    opacity: 1;
  }

  h3,
  ul {
    transition: opacity 0.15s;
  }

  .dim {
    opacity: 0.35;
  }

  .action {
    min-height: 44px;
    color: var(--color-foreground);
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
  }

  /* Row flash: no animation under reduced motion (the rules are inside the no-preference query) */
  @media (prefers-reduced-motion: no-preference) {
    .fresh {
      animation: fresh-glow 1100ms ease-out both;
    }

    .fresh.added {
      animation:
        fresh-in 220ms ease-out both,
        fresh-glow 1100ms ease-out both;
    }
  }

  @keyframes fresh-in {
    from {
      opacity: 0;
      transform: translateY(-6px);
    }
  }

  @keyframes fresh-glow {
    from {
      background: color-mix(in srgb, var(--color-primary) 32%, transparent);
    }
    to {
      background: transparent;
    }
  }
</style>
