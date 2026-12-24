<script lang="ts">
  import AuthField from "$lib/components/AuthField.svelte";
  import AuthPage from "$lib/components/AuthPage.svelte";
  import { describeAuthError, supabase } from "$lib/services/supabase";

  let email = "";
  let password = "";
  let confirmPassword = "";
  let loading = false;
  let error = "";
  let emailSent = false;

  async function handleRegister() {
    if (password.length < 6) {
      error = "The password needs at least 6 characters.";
      return;
    }

    if (password !== confirmPassword) {
      error = "The two passwords are different.";
      return;
    }

    loading = true;

    const { error: authError } = await supabase.auth.signUp({
      email,
      password,
    });

    if (authError) {
      error = describeAuthError(authError);
    } else {
      emailSent = true;
    }

    loading = false;
  }
</script>

<svelte:head>
  <title>Create account - CZmoneY</title>
</svelte:head>

{#if emailSent}
  <AuthPage title={["Email", "sent"]} blue back>
    <p class="pt-2 text-base" role="status">
      A link to confirm your account is on its way to <b
        class="font-semibold wrap-anywhere">{email}</b
      >. Open it, then sign in.
    </p>
  </AuthPage>
{:else}
  <AuthPage
    title={["Create", "account"]}
    submit={loading ? "Creating account" : "Create account"}
    busy={loading}
    blue
    bind:error
    on:submit={handleRegister}
  >
    <AuthField
      id="email"
      label="Email"
      type="email"
      bind:value={email}
      placeholder="you@example.com"
      autocomplete="email"
      hint="Enter your email address."
    />
    <AuthField
      id="password"
      label="Password"
      type="password"
      bind:value={password}
      placeholder="At least 6 characters"
      autocomplete="new-password"
      minlength={6}
      hint="The password needs at least 6 characters."
    />
    <AuthField
      id="confirmPassword"
      label="Password again"
      type="password"
      bind:value={confirmPassword}
      placeholder="The same one"
      autocomplete="new-password"
      hint="Type the password again."
    />
  </AuthPage>
{/if}
