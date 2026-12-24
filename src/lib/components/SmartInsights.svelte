<script lang="ts">
  import { onMount } from "svelte";
  import { fetchInsights, type Insight } from "$lib/services/pageData";
  import { peekPageCache, writePageCache } from "$lib/stores/pageCache";
  import { localMonthString } from "$lib/utils/localDate";

  export let userId: string;

  // The last ones of this month, which Reports has read from this device. They
  // show until the server answers.
  const name = `insights:${localMonthString()}`;
  let insights = peekPageCache<Insight[]>(userId, name) ?? [];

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

  onMount(async () => {
    const fresh = await fetchInsights();
    if (!fresh) return;
    insights = fresh;
    writePageCache(userId, name, fresh);
  });
</script>

{#if insights.length > 0}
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
