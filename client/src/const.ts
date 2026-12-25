export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

// Start Emergent-managed Google login.
// REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS, THIS BREAKS THE AUTH
export const startLogin = () => {
  const redirectUrl = window.location.origin + "/dashboard";
  window.location.href = `https://auth.emergentagent.com/?redirect=${encodeURIComponent(redirectUrl)}`;
};

export const logout = async () => {
  try {
    await fetch(`${import.meta.env.BASE_URL}api/auth/logout`, { method: "POST", credentials: "include" });
  } finally {
    window.location.href = import.meta.env.BASE_URL;
  }
};
