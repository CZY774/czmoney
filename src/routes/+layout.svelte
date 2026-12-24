<script lang="ts">
  import "../app.css";
  import { onMount } from "svelte";
  import { page } from "$app/stores";
  import { supabase, getSignedInUser } from "$lib/services/supabase";
  import { afterNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import {
    getSyncStatus,
    syncPendingTransactions,
    clearTransactionCache,
    hasRetryableItems,
  } from "$lib/services/sync";
  import Toast from "$lib/components/Toast.svelte";
  import TopNav from "$lib/components/TopNav.svelte";
  import WelcomeModal from "$lib/components/WelcomeModal.svelte";
  import { startIdleTimer, stopIdleTimer } from "$lib/utils/idle-logout";
  import {
    preloadCriticalData,
    handleVisibilityChange,
  } from "$lib/utils/pwa-perf";
  import { registerServiceWorkerUpdateHandler } from "$lib/services/serviceWorkerUpdate";
  import { checkForUpdates } from "$lib/services/versionCheck";
  import { toast } from "$lib/stores/toast";
  import { requestAddTransaction } from "$lib/stores/addTransaction";
  import { clearPageCache } from "$lib/stores/pageCache";
  import { clearStoredMonths } from "$lib/services/monthData";
  import { injectAnalytics } from "@vercel/analytics/sveltekit";

  injectAnalytics();

  let user: { id: string; email?: string } | null = null;
  // Sign-out in any path sets user to null, which stops the retry timer
  $: if (!user) clearRetryTimer();
  let loading = true;
  let syncStatus = { pending: 0, lastSync: null };
  let isOffline = false;
  let showWelcomeModal = false;
  let syncStatusInterval: ReturnType<typeof setInterval> | null = null;
  let appVersionInterval: ReturnType<typeof setInterval> | null = null;
  let cleanupVisibilityChange: (() => void) | null = null;
  let cleanupServiceWorkerUpdate: (() => void) | null = null;
  let authSubscription: { unsubscribe: () => void } | null = null;
  let offlineToastTimer: ReturnType<typeof setTimeout> | null = null;
  let offlineToastShown = false;
  let autoSyncRunning = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  // Waits before each timed retry while the network is unreachable
  const RETRY_DELAYS = [15000, 30000, 60000, 120000];
  let retryStep = 0;

  function clearRetryTimer() {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  }

  // Queues stuck on a dropped connection are retried here, since the browser
  // may never fire "online" on a weak signal. Items the server rejected wait
  // for Retry in Settings.
  async function scheduleRetry() {
    if (retryTimer || autoSyncRunning || !user || !navigator.onLine) return;
    if (!(await hasRetryableItems())) return;
    // Re-check: the state may have changed while the lookup ran
    if (retryTimer || autoSyncRunning || !navigator.onLine) return;

    const delay = RETRY_DELAYS[Math.min(retryStep, RETRY_DELAYS.length - 1)];
    retryStep++;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void autoSync({ retryableOnly: true });
    }, delay);
  }

  // Returning to the app only sends items that can be retried, so a rejected
  // item does not raise the error toast again
  async function handleVisibilityAutoSync() {
    if (document.visibilityState !== "visible") return;
    if (await hasRetryableItems()) void autoSync({ retryableOnly: true });
  }

  // Shows the offline notice only when the outage lasts a few seconds, so a
  // brief connection flap stays quiet
  function startOfflineToastTimer() {
    clearOfflineToastTimer();
    offlineToastTimer = setTimeout(() => {
      offlineToastTimer = null;
      if (!isOffline || offlineToastShown) return;
      offlineToastShown = true;
      toast.warning("You're offline");
    }, 3000);
  }

  function clearOfflineToastTimer() {
    if (offlineToastTimer) clearTimeout(offlineToastTimer);
    offlineToastTimer = null;
  }

  function handleOnline() {
    isOffline = false;
    clearOfflineToastTimer();
    offlineToastShown = false;
    if (user) {
      updateSyncStatus();
      void autoSync();
    }
  }

  function handleOffline() {
    isOffline = true;
    startOfflineToastTimer();
    clearRetryTimer();
  }

  function handleSyncStatusChanged() {
    updateSyncStatus();
    void scheduleRetry();
  }

  // Sends the queue when online and reports the result. Silent when nothing is pending.
  // The guard stops two close calls from both showing the result toast.
  async function autoSync(options: { retryableOnly?: boolean } = {}) {
    if (autoSyncRunning) return;
    if (!user || !navigator.onLine) return;
    autoSyncRunning = true;
    // This run replaces any retry that was waiting
    clearRetryTimer();

    let unreachable = 0;
    try {
      const before = await getSyncStatus();
      if (before.pending === 0) return;

      const result = await syncPendingTransactions({
        retryableOnly: options.retryableOnly,
      });
      const { synced, failed } = result;
      unreachable = result.unreachable;

      if (synced > 0) {
        await clearTransactionCache();
        toast.success(
          synced === 1
            ? "1 transaction synced"
            : `${synced} transactions synced`,
        );
      }

      if (failed > 0) {
        toast.error(
          failed === 1
            ? "1 transaction could not sync"
            : `${failed} transactions could not sync`,
          undefined,
          { label: "Settings", callback: () => goto(resolve("/settings")) },
        );
      }

      await updateSyncStatus();
    } finally {
      autoSyncRunning = false;
    }

    // A run with no unreachable items resets the backoff
    if (unreachable === 0) retryStep = 0;
    void scheduleRetry();
  }

  onMount(() => {
    window.addEventListener("syncStatusChanged", handleSyncStatusChanged);
    document.addEventListener("visibilitychange", handleVisibilityAutoSync);

    async function initializeClient() {
      // Register service worker with update detection
      if ("serviceWorker" in navigator) {
        cleanupServiceWorkerUpdate = registerServiceWorkerUpdateHandler();
      }

      user = await getSignedInUser();
      // Nobody is signed in, so nothing of an earlier account may stay here. A
      // sign-out that never reached the server ends here too.
      if (!user) void clearStoredMonths();
      loading = false;

      // Registered before anything that waits for the server
      isOffline = !navigator.onLine;
      if (isOffline) startOfflineToastTimer();
      window.addEventListener("online", handleOnline);
      window.addEventListener("offline", handleOffline);

      const { data: authState } = supabase.auth.onAuthStateChange(
        (event, session) => {
          // Without a connection an expired session is reported as none. Only a
          // real sign-out takes the account away.
          if (event === "INITIAL_SESSION" && !session) return;
          user = session?.user || null;

          // Every sign-out path (layout, Settings, idle timeout, password reset)
          // ends here, so cached pages of the old session are dropped once
          if (event === "SIGNED_OUT") {
            clearPageCache();
            void clearStoredMonths();
          }

          // Redirect to reset password page on PASSWORD_RECOVERY event
          if (event === "PASSWORD_RECOVERY") {
            goto(resolve("/auth/reset-password"));
            return;
          }

          // Start/stop idle timer based on auth state
          if (user) {
            startIdleTimer();
          } else {
            stopIdleTimer();
          }
        },
      );
      authSubscription = authState.subscription;

      if (user) {
        await updateSyncStatus();
        syncStatusInterval = setInterval(updateSyncStatus, 30000);
        startIdleTimer();
        preloadCriticalData();

        // Reopening online with a queue sends it without waiting for an online event
        void autoSync();

        // Check onboarding status
        await checkOnboardingStatus();

        // Check for updates every 5 minutes
        checkAppVersion();
        appVersionInterval = setInterval(checkAppVersion, 5 * 60 * 1000);
      }

      cleanupVisibilityChange = handleVisibilityChange();
    }

    void initializeClient();

    return () => {
      if (syncStatusInterval) clearInterval(syncStatusInterval);
      if (appVersionInterval) clearInterval(appVersionInterval);
      cleanupVisibilityChange?.();
      cleanupServiceWorkerUpdate?.();
      authSubscription?.unsubscribe();
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("syncStatusChanged", handleSyncStatusChanged);
      clearOfflineToastTimer();
      clearRetryTimer();
      document.removeEventListener(
        "visibilitychange",
        handleVisibilityAutoSync,
      );
      stopIdleTimer();
    };
  });

  async function checkOnboardingStatus() {
    if (!user) return;

    // Small delay to ensure profile is created by trigger
    await new Promise((resolve) => setTimeout(resolve, 500));

    try {
      const { data: profile, error } = await supabase
        .from("profiles")
        .select("onboarding_completed")
        .eq("id", user.id)
        .maybeSingle();

      if (error) {
        console.error("Profile fetch error:", error);
        return;
      }

      // Show modal if profile doesn't exist or onboarding not completed
      if (!profile || profile.onboarding_completed !== true) {
        showWelcomeModal = true;
      }
    } catch (error) {
      console.error("Failed to check onboarding status:", error);
    }
  }

  async function completeOnboarding() {
    if (!user) return;

    try {
      const { error } = await supabase
        .from("profiles")
        .upsert(
          { id: user.id, onboarding_completed: true },
          { onConflict: "id" },
        );

      if (error) {
        console.error("Failed to update onboarding:", error);
      }
    } catch (error) {
      console.error("Failed to update onboarding status:", error);
    }
  }

  async function checkAppVersion() {
    const { hasUpdate } = await checkForUpdates();
    if (hasUpdate) {
      toast.info("Refresh to update", "Update Available", {
        label: "Refresh",
        callback: () => window.location.reload(),
      });
    }
  }

  async function updateSyncStatus() {
    if (user) {
      syncStatus = await getSyncStatus();
    }
  }

  let cameFromApp = false;

  afterNavigate((navigation) => {
    cameFromApp = !!navigation.from;
  });

  $: currentPath = $page.url.pathname;

  const TABS = [
    { name: "Month", href: "/" },
    { name: "Budgets", href: "/budgets" },
    { name: "Reports", href: "/reports" },
  ] as const;

  // Only one navigation is on the page: words across the top from 64rem, the tab
  // bar below that
  let wide = false;

  onMount(() => {
    const query = matchMedia("(min-width: 64rem)");
    const measure = () => (wide = query.matches);
    measure();
    query.addEventListener("change", measure);
    return () => query.removeEventListener("change", measure);
  });

  // A key does what a click on its element does, on the pages that have it
  const KEYS: Record<string, string> = {
    n: 'a[aria-label="Add transaction"]',
    "/": "#month-search",
    ArrowLeft: 'button[aria-label="Previous month"]',
    ArrowRight: 'button[aria-label="Next month"]',
  };

  function onKeydown(event: KeyboardEvent) {
    // The calendar and the letters of the year have handled their own arrows
    if (event.defaultPrevented || event.repeat) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const from = event.target as Element;
    if (from.closest?.("input, select, textarea")) return;
    if (document.querySelector('[aria-modal="true"]')) return;
    const element = document.querySelector<HTMLElement>(
      KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key] ??
        "none",
    );
    if (!element) return;
    event.preventDefault();
    if (event.key === "/") element.focus();
    else element.click();
  }

  function closeSettings() {
    if (cameFromApp) history.back();
    else goto(resolve("/"));
  }

  // "synced" shows no label at all
  $: syncState = isOffline
    ? "offline"
    : syncStatus.pending > 0
      ? "pending"
      : "synced";
  $: syncLabel =
    syncState === "offline" ? "Offline" : `${syncStatus.pending} not synced`;
  $: syncShape =
    syncState === "offline"
      ? "bg-warning [clip-path:polygon(50%_4%,100%_96%,0_96%)]"
      : "rounded-full border-[1.5px] border-ink-3";
</script>

<svelte:window on:keydown={onKeydown} />

<div class="min-h-screen bg-background text-foreground">
  {#if loading}
    <div class="min-h-screen flex items-center justify-center">
      <div class="text-muted-foreground text-sm">Loading</div>
    </div>
  {:else if user && !currentPath.startsWith("/auth/")}
    <!-- A reset link signs the user in, but its page stands alone. Keeping it out
         of this branch also stops the sign-out after a new password from
         mounting the page a second time, which reported the link as expired. -->
    <svg
      class="absolute h-0 w-0 overflow-hidden"
      aria-hidden="true"
      focusable="false"
    >
      <symbol
        id="i-plus"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.5"
        stroke-linecap="square"
        stroke-linejoin="round"><path d="M5 12h14M12 5v14" /></symbol
      >
      <symbol
        id="i-gear"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        ><path
          d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
        /><circle cx="12" cy="12" r="3" /></symbol
      >
      <symbol
        id="i-x"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12" /></symbol
      >
    </svg>

    {#if wide}
      <TopNav
        path={currentPath}
        status={syncState === "synced" ? "" : syncLabel}
        offline={syncState === "offline"}
      />
    {:else}
      <!-- Mobile header: brand, sync state, settings. Navigation sits at the bottom. -->
      <header class="flex items-center justify-between px-4 pt-4 md:px-8">
        <span class="text-base font-semibold tracking-tight">CZmoneY</span>
        <div class="flex items-center gap-2">
          {#if syncState !== "synced"}
            <span class="flex items-center gap-2 text-xs text-ink-3">
              <i class="inline-block size-[9px] {syncShape}"></i>{syncLabel}
            </span>
          {/if}
          {#if currentPath === "/settings"}
            <button
              type="button"
              aria-label="Close settings"
              on:click={closeSettings}
              class="-mr-3 grid size-11 place-items-center rounded-lg text-ink-2 hover:text-foreground"
            >
              <svg class="size-5" aria-hidden="true"><use href="#i-x" /></svg>
            </button>
          {:else}
            <a
              href={resolve("/settings")}
              aria-label="Settings"
              class="-mr-3 grid size-11 place-items-center rounded-lg text-ink-2 hover:text-foreground"
            >
              <svg class="size-5" aria-hidden="true"><use href="#i-gear" /></svg
              >
            </a>
          {/if}
        </div>
      </header>

      <nav
        aria-label="Primary"
        class="fixed inset-x-0 bottom-0 z-50 flex h-[calc(68px+env(safe-area-inset-bottom,0px))] items-stretch bg-background pl-4 md:pl-8"
      >
        {#each TABS as { name, href } (href)}
          <a
            href={resolve(href)}
            data-sveltekit-preload-data
            aria-current={currentPath === href ? "page" : undefined}
            class="nav-tab flex items-center pr-[18px] pb-[env(safe-area-inset-bottom,0px)] leading-none max-[20rem]:pr-2.5 {currentPath ===
            href
              ? 'text-foreground'
              : 'text-ink-2 hover:text-foreground'}">{name}</a
          >
        {/each}
        <a
          href={resolve("/")}
          on:click={requestAddTransaction}
          aria-label="Add transaction"
          class="ml-auto flex w-21 flex-none items-center justify-center bg-primary pb-[env(safe-area-inset-bottom,0px)] text-primary-foreground hover:bg-primary/85 max-[20rem]:w-15"
        >
          <svg class="size-8.5" aria-hidden="true"><use href="#i-plus" /></svg>
        </a>
      </nav>
    {/if}

    <main
      class="min-w-0 px-4 pt-4 pb-28 sm:px-6 md:px-8 wide:px-[var(--gutter)] wide:pt-2 wide:pb-14"
    >
      <slot />
    </main>

    <WelcomeModal
      bind:open={showWelcomeModal}
      on:complete={completeOnboarding}
      on:skip={completeOnboarding}
    />
  {:else}
    <slot />
  {/if}
</div>

<Toast />
