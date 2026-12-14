import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

interface TelegramAlertPayload {
    isoCode: string;
    title: string;
    summary: string;
    severity: 'HIGH' | 'MEDIUM' | 'LOW';
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTelegramAlertPayload(value: unknown): value is TelegramAlertPayload {
    if (!isRecord(value)) return false;
    return (
        typeof value.isoCode === 'string' &&
        /^[A-Z]{2,3}$/i.test(value.isoCode) &&
        typeof value.title === 'string' &&
        value.title.trim().length > 0 &&
        value.title.length <= 200 &&
        typeof value.summary === 'string' &&
        value.summary.trim().length > 0 &&
        value.summary.length <= 1500 &&
        (value.severity === 'HIGH' || value.severity === 'MEDIUM' || value.severity === 'LOW')
    );
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

async function sendTelegramMessage(text: string): Promise<boolean> {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID;

    if (!token || !chatId) return false;

    try {
        const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: chatId,
                text,
                parse_mode: 'HTML',
                disable_web_page_preview: false,
            }),
        });
        return res.ok;
    } catch {
        return false;
    }
}

function formatAlert(alert: TelegramAlertPayload): string {
    const emoji = alert.severity === 'HIGH' ? '🔴' : alert.severity === 'MEDIUM' ? '🟡' : '🟢';
    const countryQuery = encodeURIComponent(alert.isoCode);
    return [
        `${emoji} <b>AXIS AFRICA ALERT</b>`,
        ``,
        `<b>${escapeHtml(alert.title)}</b>`,
        `📍 Country: <code>${escapeHtml(alert.isoCode)}</code>`,
        `⚠️ Severity: <b>${escapeHtml(alert.severity)}</b>`,
        ``,
        escapeHtml(alert.summary),
        ``,
        `🔗 <a href="https://axis-mocha.vercel.app?country=${countryQuery}">View on AXIS Africa</a>`,
    ].join('\\n');
}

export async function POST(request: NextRequest) {
    // Check if Telegram is configured
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID;
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;

    if (!token || !chatId || !secret) {
        return NextResponse.json(
            { error: 'Telegram not configured. Set TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, and TELEGRAM_WEBHOOK_SECRET env vars.' },
            { status: 503 }
        );
    }

    // Validate webhook secret
    const provided = request.headers.get('x-webhook-secret');
    if (provided !== secret) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    try {
        const body: unknown = await request.json();
        const bodyRecord = isRecord(body) ? body : null;

        // Support both single alert and Supabase webhook payload formats
        let alerts: unknown[] = [];

        if (bodyRecord?.type === 'INSERT' && bodyRecord.record) {
            // Supabase webhook format
            alerts = [bodyRecord.record];
        } else if (bodyRecord && Array.isArray(bodyRecord.alerts)) {
            alerts = bodyRecord.alerts;
        } else if (isTelegramAlertPayload(body)) {
            // Direct single alert
            alerts = [body];
        } else {
            return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
        }

        // Only send valid HIGH severity alerts by default
        const highAlerts = alerts
            .filter(isTelegramAlertPayload)
            .filter((alert) => alert.severity === 'HIGH');

        if (highAlerts.length === 0) {
            return NextResponse.json({ sent: 0, message: 'No HIGH severity alerts to send' });
        }

        let sent = 0;
        for (const alert of highAlerts) {
            const message = formatAlert(alert);
            const ok = await sendTelegramMessage(message);
            if (ok) sent++;
        }

        return NextResponse.json({ sent, total: highAlerts.length });
    } catch {
        return NextResponse.json(
            { error: 'Failed to process webhook' },
            { status: 500 }
        );
    }
}

// Health check
export async function GET() {
    const configured = !!(
        process.env.TELEGRAM_BOT_TOKEN &&
        process.env.TELEGRAM_CHAT_ID &&
        process.env.TELEGRAM_WEBHOOK_SECRET
    );
    return NextResponse.json({
        service: 'AXIS Africa Telegram Alerts',
        configured,
        message: configured
            ? 'Telegram bot is configured and ready.'
            : 'Set TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, and TELEGRAM_WEBHOOK_SECRET env vars to enable.',
    });
}
