/**
 * Fetch with automatic timeout and abort support. Both stay in force until the whole body
 * has arrived, so a server that sends headers and then stalls cannot hang the caller.
 * @param {string} url 
 * @param {object} options 
 * @param {number} timeoutMs - Timeout in milliseconds (default 10s)
 * @returns {Promise<Response>} Response whose body is already downloaded
 */
export async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const { signal: externalSignal, ...restOptions } = options;
    let timedOut = false;
    let externalAbortReason = null;

    const handleExternalAbort = () => {
        externalAbortReason = externalSignal?.reason || Object.assign(new Error('Request aborted'), { name: 'AbortError' });
        controller.abort(externalAbortReason);
    };
    if (externalSignal) {
        if (externalSignal.aborted) {
            handleExternalAbort();
        } else {
            externalSignal.addEventListener('abort', handleExternalAbort, { once: true });
        }
    }

    const timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, timeoutMs);

    try {
        const response = await fetch(url, {
            ...restOptions,
            signal: controller.signal,
        });
        const body = await response.arrayBuffer();
        return new Response(body.byteLength > 0 ? body : null, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
        });
    } catch (error) {
        if (externalAbortReason) {
            throw externalAbortReason;
        }
        if (timedOut) {
            throw new Error(`Request timeout after ${timeoutMs}ms`);
        }
        // Node reports every DNS, refused, and dropped connection as "fetch failed".
        if (error?.name === 'TypeError') {
            throw new Error(`Could not connect to ${new URL(url).hostname}`, { cause: error });
        }
        throw error;
    } finally {
        clearTimeout(timeoutId);
        externalSignal?.removeEventListener('abort', handleExternalAbort);
    }
}

/**
 * Describe a failed provider response: its status, plus any short plain-text explanation.
 * HTML error pages are left out because the message can be shown to the user.
 */
export async function describeFailedResponse(response) {
    const body = await response.text().catch(() => '');
    const detail = /^\s*</.test(body) ? '' : body.replace(/\s+/g, ' ').trim().slice(0, 160);
    return detail ? `${response.status} ${detail}` : String(response.status);
}
