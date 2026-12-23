import { redirect } from "@sveltejs/kit";
import { resolve } from "$app/paths";
import type { PageLoad } from "./$types";

// The list lives on Month now. Old links and home screen shortcuts still land there.
export const load: PageLoad = () => redirect(307, resolve("/"));
