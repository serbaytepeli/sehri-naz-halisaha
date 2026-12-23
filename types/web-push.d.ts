// web-push 4.x tür tanımı içermez; yalnızca kullanılan kısım (lib/notify.ts, tests/push.test.ts).
declare module 'web-push' {
  export type PushSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };
  export type RequestOptions = {
    vapidDetails?: { subject: string; publicKey: string; privateKey: string };
    TTL?: number;
    urgency?: 'very-low' | 'low' | 'normal' | 'high';
    topic?: string;
    timeout?: number;
  };
  export function sendNotification(sub: PushSubscription, payload: string, options?: RequestOptions): Promise<{ statusCode: number }>;
  export function generateRequestDetails(
    sub: PushSubscription,
    payload: string,
    options?: RequestOptions,
  ): { method: string; headers: Record<string, string | number>; body: Buffer; endpoint: string };
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
}
