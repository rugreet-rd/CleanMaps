// POST /api/subscription/verify
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

async function verifySupabaseUser(request, env) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;

  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: env.SUPABASE_SERVICE_ROLE_KEY
    }
  });
  if (!res.ok) return null;
  return await res.json();
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const user = await verifySupabaseUser(request, env);
  if (!user?.id) {
    return json({ error: "Unauthorized." }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }

  const { orderId, paymentId, signature, planId } = body || {};
  if (!orderId || !paymentId || !signature || !planId) {
    return json({ error: "Missing payment verification fields." }, 400);
  }

  // TODO (when live payment gateway is connected):
  // Verify HMAC-SHA256(orderId + "|" + paymentId, env.PAYMENT_PROVIDER_SECRET) === signature
  // using Web Crypto API (crypto.subtle.importKey / verify).

  // Update Supabase profiles using the server-side service role key
  const patchRes = await fetch(
    `${env.SUPABASE_URL}/rest/v1/profiles?user_id=eq.${encodeURIComponent(user.id)}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        has_supporter_badge: true,
        has_paid_subscription: true
      })
    }
  );

  if (!patchRes.ok) {
    const errText = await patchRes.text();
    return json({ error: "Could not activate supporter badge.", detail: errText }, 500);
  }

  return json({
    ok: true,
    hasSupporterBadge: true,
    planId,
    orderId
  });
}
