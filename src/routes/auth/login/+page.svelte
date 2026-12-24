<script lang="ts">
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import AuthField from "$lib/components/AuthField.svelte";
  import AuthPage from "$lib/components/AuthPage.svelte";
  import { describeAuthError, supabase } from "$lib/services/supabase";

  let email = "";
  let password = "";
  let loading = false;
  let error = "";

  async function handleLogin() {
    loading = true;

    const { error: authError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (authError) {
      error = describeAuthError(authError);
    } else {
      goto(resolve("/"));
    }

    loading = false;
  }
</script>

<svelte:head>
  <title>Sign in - CZmoneY</title>
</svelte:head>

<AuthPage
  title={["Sign in"]}
  submit={loading ? "Signing in" : "Sign in"}
  busy={loading}
  other="/auth/register"
  bind:error
  on:submit={handleLogin}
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
    placeholder="Your password"
    autocomplete="current-password"
    hint="Enter your password."
  />
  <a
    slot="after"
    href={resolve("/auth/forgot-password")}
    class="mt-2 inline-flex min-h-11 items-center text-[15px] text-blue-text"
    >Forgot password?</a
  >
</AuthPage>
