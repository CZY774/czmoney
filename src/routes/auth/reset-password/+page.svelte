<script lang="ts">
  import { onMount } from "svelte";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import AuthField from "$lib/components/AuthField.svelte";
  import AuthPage from "$lib/components/AuthPage.svelte";
  import { describeAuthError, supabase } from "$lib/services/supabase";
  import { toast } from "$lib/stores/toast";

  let password = "";
  let confirmPassword = "";
  let loading = false;
  let error = "";
  let validToken = false;

  // What the link brought stays in the address until the server has checked it
  const checkAgain = () => location.reload();

  onMount(() => {
    async function initializeResetPassword() {
      const { data } = await supabase.auth.getSession();

      if (data.session) {
        validToken = true;
      } else if (!navigator.onLine) {
        error =
          "You are offline. Your link is checked when the connection is back.";
        window.addEventListener("online", checkAgain);
      } else {
        error = "This reset link is not valid or has expired.";
        setTimeout(() => goto(resolve("/auth/forgot-password")), 2000);
      }
    }

    void initializeResetPassword();
    return () => window.removeEventListener("online", checkAgain);
  });

  async function handleSubmit() {
    if (password.length < 6) {
      error = "The password needs at least 6 characters.";
      return;
    }

    if (password !== confirmPassword) {
      error = "The two passwords are different.";
      return;
    }

    loading = true;

    const { error: updateError } = await supabase.auth.updateUser({
      password: password,
    });

    loading = false;

    if (updateError) {
      error = describeAuthError(updateError);
    } else {
      toast.success("Password updated");
      await supabase.auth.signOut();
      setTimeout(() => goto(resolve("/auth/login")), 1500);
    }
  }
</script>

<svelte:head>
  <title>New password - CZmoneY</title>
</svelte:head>

{#if validToken}
  <AuthPage
    title={["New", "password"]}
    submit={loading ? "Saving" : "Save password"}
    busy={loading}
    bind:error
    on:submit={handleSubmit}
  >
    <AuthField
      id="password"
      label="New password"
      type="password"
      bind:value={password}
      placeholder="At least 6 characters"
      autocomplete="new-password"
      minlength={6}
      disabled={loading}
      hint="The password needs at least 6 characters."
    />
    <AuthField
      id="confirmPassword"
      label="Password again"
      type="password"
      bind:value={confirmPassword}
      placeholder="The same one"
      autocomplete="new-password"
      disabled={loading}
      hint="Type the password again."
    />
  </AuthPage>
{:else}
  <AuthPage title={["New", "password"]} {error}>
    {#if !error}
      <p class="pt-2 text-[15px] text-ink-2" role="status">
        Checking your reset link
      </p>
    {/if}
  </AuthPage>
{/if}
