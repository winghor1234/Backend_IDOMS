import type http from 'node:http'
import { logger } from '@/config/logger'
import { previewCatalogue } from './preview.catalogue'
import { previewRequestSchema, renderPreview } from './preview.render'

/**
 * The two routes that let something else show a preview of what this worker sends.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * `/internal/*` MEANS ClusterIP, NOT authenticated.
 *
 *   Same posture as `/metrics` beside it and as hankha-notify-console: no Ingress, reached
 *   from inside the cluster or by `kubectl port-forward`. Nothing here sends a message,
 *   writes a row, or returns a credential — the worst a caller gets is our own marketing
 *   HTML and a token that grants nothing — so the network boundary is proportionate. If
 *   this ever gets an Ingress, that means a shared secret checked here plus a
 *   NetworkPolicy, and neither before somebody actually asks for it.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */

/** A preview request is a few hundred bytes; larger is not something to spend memory on. */
const MAX_BODY_BYTES = 64 * 1024

function readBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = []
        let size = 0
        req.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > MAX_BODY_BYTES) {
                reject(new Error('body too large'))
                req.destroy()
                return
            }
            chunks.push(chunk)
        })
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
        req.on('error', reject)
    })
}

function json(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
}

/**
 * Handle `/internal/templates` and `/internal/render`, or report that this was not one of
 * ours so the caller's 404 stays the single place a miss is answered.
 *
 * Returns `true` when it has written a response.
 */
export async function handlePreviewRoute(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string
): Promise<boolean> {
    if (pathname === '/internal/templates') {
        if (req.method !== 'GET') {
            json(res, 405, { error: 'method_not_allowed', allow: 'GET' })
            return true
        }
        json(res, 200, await previewCatalogue())
        return true
    }

    if (pathname === '/internal/render') {
        if (req.method !== 'POST') {
            json(res, 405, { error: 'method_not_allowed', allow: 'POST' })
            return true
        }

        let raw: string
        try {
            raw = await readBody(req)
        } catch (error) {
            json(res, 413, { error: 'body_too_large', message: String(error) })
            return true
        }

        let parsedJson: unknown
        try {
            parsedJson = JSON.parse(raw)
        } catch {
            json(res, 400, { error: 'invalid_json' })
            return true
        }

        const parsed = previewRequestSchema.safeParse(parsedJson)
        if (!parsed.success) {
            // The issue list travels back whole. A caller debugging a rejected var needs to
            // know WHICH key was wrong, and this endpoint is reachable only from inside the
            // cluster, so there is nothing here worth withholding from it.
            json(res, 400, {
                error: 'invalid_request',
                issues: parsed.error.issues.map((issue) => ({
                    path: issue.path.join('.'),
                    message: issue.message
                }))
            })
            return true
        }

        try {
            const { template_id, locale, vars } = parsed.data
            const rendered = renderPreview(template_id, locale, vars)
            json(res, 200, {
                template_id,
                locale,
                subject: rendered.subject,
                html: rendered.html,
                text: rendered.text
            })
        } catch (error) {
            // A template that throws is a bug in this process, not a bad request. It is
            // logged rather than swallowed because the caller's 500 says nothing useful.
            logger.error({
                template: parsed.data.template_id,
                locale: parsed.data.locale,
                err: error instanceof Error ? error.message : String(error)
            }, 'preview: render failed')
            json(res, 500, { error: 'render_failed' })
        }
        return true
    }

    return false
}
