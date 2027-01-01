// POST /api/subscription/create-order
const SUPPORT_PLANS = {
  support_200: { amountInr: 200, label: "Supporter (₹200)" },
  support_500: { amountInr: 500, label: "Popular (₹500)" },
  support_1000: { amountInr: 1000, label: "Patron (₹1000)" }
};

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
  return await res.json(); // { id, email, ... }
}

export async function onRequestPost(context) {
  const { request, env } = context;

  // 1. Verify caller is signed in
  const user = await verifySupabaseUser(request, env);
  if (!user?.id) {
    return json({ error: "Sign in required to start a support plan." }, 401);
  }

  // 2. Validate planId strictly on the server (never trust client-supplied amount)
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }

  const plan = SUPPORT_PLANS[body?.planId];
  if (!plan) {
    return json({ error: "Invalid support plan selected." }, 400);
  }

  // 3. Create payment order on the server
  // When connecting Razorpay/Cashfree, replace this mock block with their Orders API call
  // using env.PAYMENT_PROVIDER_KEY_ID and env.PAYMENT_PROVIDER_SECRET.
  const orderId = `order_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;

  return json({
    ok: true,
    orderId,
    planId: body.planId,
    amountInr: plan.amountInr,
    amountPaise: plan.amountInr * 100,
    currency: "INR",
    label: plan.label,
    userId: user.id
  });
}
