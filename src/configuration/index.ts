import * as dotenv from 'dotenv';

dotenv.config();

export default () => ({
  port: parseInt(process.env.PORT, 0) || parseInt(process.env.Port, 0),
  dbConnectionString: process.env.DbConnectionString,
  isProduction: process.env.NODE_ENV === 'production',
  /// The sites whose pages may call the API from a browser.
  webOrigins: (
    process.env.WebOrigins?.trim() ||
    'https://iet-console.plinthconsult.com,https://iet.plinthconsult.com'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  /// What Cloudflare sends in `X-Edge-Key`. Unset: nothing is checked.
  edgeKey: process.env.EdgeKey?.trim(),
  jwtScret: process.env.JwtSecret,
  apiKey: process.env.ApiKey,
  apiSecret: process.env.ApiSecret,
  cloudName: process.env.CloudName,
  /// Email goes through Resend. `apiKey` and `from` are required.
  resend: {
    apiKey: process.env.ResendApiKey?.trim(),
    from: process.env.EmailFrom?.trim(),
    replyTo: process.env.EmailReplyTo?.trim(),
  },
  googleAuthUrl: process.env.GoogleAuthUrl,
  firebaseProjectId: process.env.FirebaseProjectId,
  firebasePrivateKey: process.env.FirebasePrivateKey?.replace(/\\n/g, '\n'),
  firebaseClientEmail: process.env.FirebaseClientEmail,
  /// LetsFish, as LiveArch and Pulse: texts admin sign-in codes.
  sms: {
    appId: process.env.LetsFishAppId,
    appSecret: process.env.LetsFishAppSecret,
    senderId: process.env.LetsFishSenderId,
    smsApi: process.env.LetsFishSmsApi?.replace(/\/+$/, ''),
    token: process.env.LetsFishToken,
  },
  admin: {
    /// Becomes the first Owner when there are no admins yet (233… or 0…).
    firstAdminPhone: process.env.FirstAdminPhone,
    /// How long a console session lasts.
    sessionHours: Number(process.env.AdminSessionHours) || 12,
  },
  billing: {
    /// Days a paid plan keeps working after its end date while the renewal
    /// is unpaid; then it falls back to Regular.
    graceDays: Number(process.env.BillingGraceDays) || 3,
    /// Days before a plan's end date that its renewal invoice goes out.
    renewalNoticeDays: Number(process.env.BillingRenewalNoticeDays) || 3,
  },
  paystackConfig: {
    url: process.env.PaystackBaseUrl || 'https://api.paystack.co',
    /// Where Paystack's checkout goes when it's done; the app watches for
    /// this address and closes the checkout.
    callbackUrl:
      process.env.PaystackCallbackUrl ||
      `${process.env.ApiBaseUrl}/api/invoices/update-status`,
    currency: process.env.PaystackCurrency || 'GHS',
    /// Paystack's units per cedi: 100 (pesewas) in production. 1 makes a
    /// GHS 20 plan cost 20 pesewas, for trying a live key safely.
    amountMultiplier: Number(process.env.PaystackAmountMultiplier) || 100,
    /// Paystack needs an email; users without one get `<id>@` this domain.
    emailDomain: process.env.PaystackEmailDomain || 'users.ietracker.app',
    secretKey: process.env.PaystackSecretKey,
  },
  baseUrl: process.env.ApiBaseUrl,
});
