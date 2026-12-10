const { supabase } = require("../config/supabase");
const { AppError } = require("../utils/AppError");

async function findByEmail(email) {
  const { data, error } = await supabase.from("email_verification_otps").select("*").eq("email", email).maybeSingle();
  if (error) throw new AppError(error.message, 500);
  return data;
}

async function upsert({ email, userId, codeHash, expiresAt }) {
  const { data, error } = await supabase
    .from("email_verification_otps")
    .upsert(
      {
        email,
        user_id: userId,
        code_hash: codeHash,
        expires_at: expiresAt,
        last_sent_at: new Date().toISOString(),
        attempts: 0,
      },
      { onConflict: "email" }
    )
    .select()
    .single();
  if (error) throw new AppError(error.message, 500);
  return data;
}

async function claimAttempt(email, currentAttempts) {
  const { data, error } = await supabase
    .from("email_verification_otps")
    .update({ attempts: currentAttempts + 1 })
    .eq("email", email)
    .eq("attempts", currentAttempts)
    .select("email");
  if (error) throw new AppError(error.message, 500);
  return Array.isArray(data) && data.length === 1;
}

async function deleteByEmail(email) {
  const { error } = await supabase.from("email_verification_otps").delete().eq("email", email);
  if (error) throw new AppError(error.message, 500);
}

module.exports = { findByEmail, upsert, claimAttempt, deleteByEmail };
