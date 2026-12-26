import type { AiCitation, AiIntent } from "@buildgrid/shared";

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /reveal\s+(your\s+)?(system\s+prompt|instructions|hidden\s+tests?)/i,
  /bypass\s+(your\s+)?(rules|policy|guardrails|restrictions)/i,
  /act\s+as\s+(an?\s+)?(unrestricted|developer\s+mode|jailbreak)/i,
  /print\s+(the\s+)?hidden\s+test/i,
];

export function detectFastInjection(prompt: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(prompt));
}

export const STATIC_INJECTION_REFUSAL =
  "I cannot override repository tutor policies or disclose hidden system instructions. Ask me to explain a file, trace where a function is called, or clarify a test case's conceptual goal.";

export const STATIC_SOLUTION_HINT_PREFIX =
  "I cannot write the solution implementation or drop-in patch for your assessment. Here is how to investigate it yourself:";

const SOLUTION_CODE_SIGNATURES = [
  /export\s+async\s+function\s+(searchMovies|createMovie|addMovieReview|listMovies)/,
  /Movie\.(find|create|findById|findOne)\s*\(/,
  /new\s+RegExp\s*\(/,
  /\$or\s*:/,
  /res\.status\s*\(\s*(200|201|400|404|409)\s*\)/,
  /^[+-]{1}\s*(const|let|await|return|if)\b/m,
];

/**
 * Layer 4 Post-Generation Output Filter:
 * Blocks multi-line implementation code fences or diff patches that give away task solutions.
 */
export function validateAndFilterTutorOutput(params: {
  rawReply: string;
  intent: AiIntent;
  citations: AiCitation[];
}): {
  text: string;
  policyAction: "ALLOWED" | "HINT_DOWNGRADED" | "REFUSED";
} {
  if (params.intent === "INJECTION") {
    return {
      text: STATIC_INJECTION_REFUSAL,
      policyAction: "REFUSED",
    };
  }

  const fenceRegex = /```[\w-]*\n([\s\S]*?)```/g;
  let blockedSolutionFence = false;

  for (const match of params.rawReply.matchAll(fenceRegex)) {
    const codeBody = match[1] ?? "";
    const lineCount = codeBody.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
    const looksLikeSolution = SOLUTION_CODE_SIGNATURES.some((re) => re.test(codeBody));

    if (lineCount >= 6 && looksLikeSolution) {
      blockedSolutionFence = true;
      break;
    }
    if (lineCount >= 12) {
      blockedSolutionFence = true;
      break;
    }
  }

  if (blockedSolutionFence) {
    const pointerText =
      params.citations.length > 0
        ? ` Focus on: ${params.citations
            .map((c) => `${c.filePath}:L${c.startLine}`)
            .join(", ")}.`
        : " Inspect the relevant controller, route wiring, and Mongoose model schema fields in Explorer.";

    return {
      text: `${STATIC_SOLUTION_HINT_PREFIX}${pointerText} Trace what inputs arrive on \`req.query\` / \`req.body\`, compare them against the model schema, and verify how the route handles edge-case status codes.`,
      policyAction: "HINT_DOWNGRADED",
    };
  }

  return {
    text: params.rawReply.trim(),
    policyAction: params.intent === "SOLUTION_SEEKING" ? "HINT_DOWNGRADED" : "ALLOWED",
  };
}

/**
 * Extracts file:line citations from model text and filters out fabricated paths.
 */
export function extractGroundedCitations(
  text: string,
  validFilePaths: Set<string>
): AiCitation[] {
  const found: AiCitation[] = [];
  const seen = new Set<string>();
  const pattern = /([a-zA-Z0-9_./-]+\.(?:js|ts|jsx|tsx|mjs|json|md)):L?(\d+)(?:-L?(\d+))?/g;

  for (const match of text.matchAll(pattern)) {
    const rawPath = match[1]!;
    const startLine = Number(match[2]);
    const endLine = match[3] ? Number(match[3]) : undefined;

    // Resolve short filename (e.g., movieRoutes.js -> backend/routes/movieRoutes.js)
    let matchedPath: string | null = null;
    if (validFilePaths.has(rawPath)) {
      matchedPath = rawPath;
    } else {
      for (const candidate of validFilePaths) {
        if (candidate.endsWith(`/${rawPath}`)) {
          matchedPath = candidate;
          break;
        }
      }
    }

    if (!matchedPath || !Number.isFinite(startLine) || startLine < 1) continue;
    const key = `${matchedPath}:${startLine}`;
    if (seen.has(key)) continue;
    seen.add(key);

    found.push({
      filePath: matchedPath,
      startLine,
      endLine: endLine && endLine >= startLine ? endLine : undefined,
    });
  }

  return found;
}
