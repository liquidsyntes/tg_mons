export function collectSensitiveEnvSecrets(): readonly (string | undefined)[] {
  const databaseUrl = process.env.DATABASE_URL;
  const databasePassword = databaseUrl && URL.canParse(databaseUrl) ? new URL(databaseUrl).password : undefined;
  let decodedPassword = databasePassword;
  if (databasePassword) {
    try {
      decodedPassword = decodeURIComponent(databasePassword);
    } catch {
      // Keep the encoded password when the URL contains invalid escapes.
    }
  }

  return [
    process.env.TG_SESSION, process.env.TG_SESSION_LOCAL, process.env.TG_API_HASH,
    process.env.TELEGRAM_BOT_TOKEN, process.env.COLLECT_API_TOKEN, process.env.OPENROUTER_API_KEY,
    databaseUrl, databasePassword, decodedPassword,
  ];
}
