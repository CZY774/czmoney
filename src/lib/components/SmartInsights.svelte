<script lang="ts">
  import { onMount } from "svelte";
  import { getAccessToken } from "$lib/services/supabase";
  import { localDateString, localMonthString } from "$lib/utils/localDate";
  import { peekPageCache, writePageCache } from "$lib/stores/pageCache";

  export let userId: string;

  interface Insight {
    type: string;
    severity: "critical" | "high" | "medium" | "low";
    title: string;
    message: string;
    data: Record<string, unknown>;
  }

  // The last ones of this month, which Reports has read from this device. They
  // show until the server answers.
  const stored = peekPageCache<{ month: string; insights: Insight[] }>(
    userId,
    "insights",
  );
  const known = stored?.month === localMonthString() ? stored.insights : null;
  let insights: Insight[] = known ?? [];
  let loading = !known;

  // Severity is carried by shape and label. Color only reinforces it.
  const severityMeta = {
    critical: {
      label: "Critical",
      shape: "bg-critical [clip-path:polygon(50%_4%,100%_96%,0_96%)]",
    },
    high: {
      label: "High",
      shape: "bg-serious [clip-path:polygon(50%_4%,100%_96%,0_96%)]",
    },
    medium: { label: "Medium", shape: "rounded-full bg-warning" },
    low: { label: "Low", shape: "rounded-full border-[1.5px] border-ink-3" },
  };

  onMount(() => {
    void loadInsights();
  });

  async function loadInsights() {
    try {
      const { token } = await getAccessToken();
      if (!token) return;

      const response = await fetch(`/api/insights?today=${localDateString()}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (response.ok) {
        const result = await response.json();
        insights = result.insights || [];
        writePageCache(userId, "insights", {
          month: localMonthString(),
          insights,
        });
      }
    } catch (error) {
      console.error("Failed to load insights:", error);
    } finally {
      loading = false;
    }
  }
</script>

{#if loading}
  <!-- Room for one of them, so what is below moves less -->
  <div class="h-[180px]"></div>
{:else if insights.length > 0}
  <section class="pt-10" aria-labelledby="h-insights">
    <h2
      id="h-insights"
      class="flex min-h-11 items-center text-xl font-semibold"
    >
      Insights
    </h2>
    <ul class="space-y-5">
      {#each insights as insight (insight.title)}
        {@const meta = severityMeta[insight.severity]}
        <li>
          <p class="flex items-baseline gap-2">
            <i class="inline-block size-[9px] flex-none {meta.shape}"></i>
            <span class="min-w-0 flex-1">{insight.title}</span>
            <span class="text-sm text-ink-2">{meta.label}</span>
          </p>
          <p class="mt-1 max-w-prose text-[15px] leading-normal text-ink-2">
            {insight.message}
          </p>
        </li>
      {/each}
    </ul>
  </section>
{/if}
