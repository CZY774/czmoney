<script lang="ts">
  import AuthField from "$lib/components/AuthField.svelte";
  import AuthPage from "$lib/components/AuthPage.svelte";
  import { describeAuthError, supabase } from "$lib/services/supabase";

  let email = "";
  let loading = false;
  let error = "";
  let emailSent = false;

  async function handleSubmit() {
    loading = true;

    const { error: sendError } = await supabase.auth.resetPasswordForEmail(
      email,
      { redirectTo: `${window.location.origin}/auth/reset-password` },
    );

    loading = false;

    if (sendError) {
      error = describeAuthError(sendError);
    } else {
      emailSent = true;
    }
  }
</script>

<svelte:head>
  <title>Reset password - CZmoneY</title>
</svelte:head>

{#if emailSent}
  <AuthPage title={["Email", "sent"]} back>
    <p class="pt-2 text-base text-ink-2" role="status">
      A reset link is on its way to <b
        class="font-semibold wrap-anywhere text-foreground">{email}</b
      >. It expires in one hour.
    </p>
  </AuthPage>
{:else}
  <AuthPage
    title={["Reset", "password"]}
    submit={loading ? "Sending" : "Send link"}
    busy={loading}
    bind:error
    on:submit={handleSubmit}
  >
    <p class="pt-2 text-[15px] text-ink-2">
      Enter your email and we'll send a link to set a new one.
    </p>
    <AuthField
      id="email"
      label="Email"
      type="email"
      bind:value={email}
      placeholder="you@example.com"
      autocomplete="email"
      hint="Enter your email address."
    />
  </AuthPage>
{/if}
