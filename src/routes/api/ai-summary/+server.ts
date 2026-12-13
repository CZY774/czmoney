import { json, type RequestHandler } from "@sveltejs/kit";
import { GoogleGenAI } from "@google/genai";
import { checkAIRateLimit } from "$lib/security/ratelimit";
import { validateAndSanitize, aiSummarySchema } from "$lib/security/sanitize";
import { authenticate, getSupabaseClient } from "$lib/middleware/auth";
import { handleError, AppError, logError } from "$lib/services/errorHandler";
import { monthEndDateString } from "$lib/utils/localDate";
import {
  AI_SUMMARY_SYSTEM_PROMPT,
  buildSummaryData,
  dataHash,
  monthKeys,
  type SummaryTxn,
} from "$lib/server/aiSummaryData";

async function handleRequest(request: Request, url: URL) {
  try {
    const { error, user } = await authenticate(request);
    if (error) return error;

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      throw new AppError("AI service temporarily unavailable", 503);
    }

    const supabase = getSupabaseClient();
    const genAI = new GoogleGenAI({ apiKey: geminiKey });

    let month = url.searchParams.get("month");
    let lookback = parseInt(url.searchParams.get("lookback") || "3");
    let forceRefresh = url.searchParams.get("refresh") === "true";

    if (!month && request.method === "POST") {
      const body = await request.json();
      month = body.month;
      lookback = body.lookback || 3;
      forceRefresh = body.refresh || false;
    }

    if (!month) {
      throw new AppError("Month parameter required (YYYY-MM)", 400);
    }

    validateAndSanitize(aiSummarySchema, { month });
    if (lookback < 1 || lookback > 12) lookback = 3;

    const keys = monthKeys(month, lookback);
    const results = await Promise.all(
      keys.map((key) => {
        const [y, m] = key.split("-").map(Number);
        return supabase
          .from("transactions")
          .select("id, txn_date, type, amount, description, categories(name)")
          .eq("user_id", user!.id)
          .gte("txn_date", `${key}-01`)
          .lte("txn_date", monthEndDateString(y, m));
      }),
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) throw failed.error;
    const txns = results.flatMap(
      (r) => r.data ?? [],
    ) as unknown as SummaryTxn[];
    const hash = dataHash(txns);
    const currentCount = txns.filter((t) =>
      t.txn_date.startsWith(month),
    ).length;

    if (!forceRefresh) {
      const { data: cached } = await supabase
        .from("ai_summaries")
        .select("*")
        .eq("user_id", user!.id)
        .eq("month", month)
        .maybeSingle();

      if (cached) {
        // Rows saved before data_hash existed have null, so they show as stale.
        return json({
          summary: cached.summary,
          generated_at: cached.generated_at,
          is_stale: cached.data_hash !== hash,
          transaction_count: currentCount,
          cached_count: cached.transaction_count,
        });
      }
    }

    const summaryData = buildSummaryData(month, lookback, txns);
    if (!summaryData) {
      return json({
        summary: "No transactions this month yet. Add some to get a summary.",
        generated_at: new Date().toISOString(),
        is_stale: false,
        transaction_count: 0,
      });
    }

    // Counted only when Gemini is called; reading a saved summary is free
    const { success } = await checkAIRateLimit(user!.id);
    if (!success) {
      throw new AppError("Rate limit exceeded. Try again later.", 429);
    }

    const response = await genAI.models.generateContent({
      model: "gemini-2.5-flash",
      contents: `DATA:\n${JSON.stringify(summaryData, null, 2)}`,
      config: {
        systemInstruction: AI_SUMMARY_SYSTEM_PROMPT,
        // The numbers are computed above, so the model only writes; thinking adds latency and free-tier tokens
        thinkingConfig: { thinkingBudget: 0 },
      },
    });
    const aiSummary =
      (response.text ?? "")
        .replace(/\*\*|__|`/g, "")
        .replace(/\s*\u2014\s*/g, ", ")
        .trim() || "Unable to generate insights at this time.";

    const generatedAt = new Date().toISOString();
    // The table is unique on (user_id, month); without onConflict a refresh collides with the saved row and is not stored
    const { error: saveError } = await supabase.from("ai_summaries").upsert(
      {
        user_id: user!.id,
        month,
        summary: aiSummary,
        transaction_count: currentCount,
        data_hash: hash,
        generated_at: generatedAt,
      },
      { onConflict: "user_id,month" },
    );
    if (saveError) logError(saveError, "AI Summary save");

    return json({
      summary: aiSummary,
      generated_at: generatedAt,
      is_stale: false,
      transaction_count: currentCount,
    });
  } catch (error) {
    logError(error, "AI Summary");

    if (error instanceof AppError) {
      return json({ error: error.message }, { status: error.statusCode });
    }

    if (error instanceof Error) {
      if (
        error.message.includes("Gemini") ||
        error.message.includes("GoogleGenerativeAI")
      ) {
        return json(
          {
            error: "AI service unavailable",
            details: "Gemini API error - check API key and quota",
          },
          { status: 503 },
        );
      }
    }

    return handleError(error, "AI Summary");
  }
}

export const GET: RequestHandler = async ({ request, url }) => {
  return handleRequest(request, url);
};

export const POST: RequestHandler = async ({ request, url }) => {
  return handleRequest(request, url);
};
