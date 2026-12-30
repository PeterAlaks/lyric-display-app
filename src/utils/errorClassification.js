export function classifyError(error) {
    const message = error?.message?.toLowerCase() || '';

    // Network/connectivity errors
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return {
            type: 'offline',
            title: 'No internet connection',
            message: 'Please check your network connection and try again.',
            retryable: true,
        };
    }

    if (message.includes('network') || message.includes('fetch') || message.includes('could not connect')) {
        return {
            type: 'network',
            title: 'Connection failed',
            message: 'Unable to reach the server. Please check your internet connection.',
            retryable: true,
        };
    }

    if (message.includes('timeout') || message.includes('timed out')) {
        return {
            type: 'timeout',
            title: 'Connection timeout',
            message: 'The request took too long. Please try again.',
            retryable: true,
        };
    }

    // HTTP errors
    if (/\b404\b|not found|could not find lyrics|does not have lyrics|returned empty lyrics/.test(message)) {
        return {
            type: 'not_found',
            title: 'Lyrics not found',
            message: 'This song may not be available from this provider. Try another result.',
            retryable: false,
        };
    }

    if (/\b50[234]\b|service unavailable/.test(message)) {
        return {
            type: 'service_unavailable',
            title: 'Service temporarily unavailable',
            message: 'The provider is currently experiencing issues. Please try again later.',
            retryable: true,
        };
    }

    if (/\b429\b|rate limit/.test(message)) {
        return {
            type: 'rate_limit',
            title: 'Too many requests',
            message: 'Please wait a moment before searching again.',
            retryable: true,
        };
    }

    // Generic server error
    if (/\b500\b|server error/.test(message)) {
        return {
            type: 'server_error',
            title: 'Server error',
            message: 'The provider encountered an error. Please try again later.',
            retryable: true,
        };
    }

    // Default
    return {
        type: 'unknown',
        title: 'Unable to complete request',
        message: error?.message || 'An unexpected error occurred.',
        retryable: true,
    };
}