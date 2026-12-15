// Saves a file the person asked for. Browsers and Tauri follow a download link; the Android
// app's WebView ignores one, so there the file is written to the app's cache and the share
// sheet opens (save to Files, send by mail…).

/** A blob as base64 without the data-URL prefix: Filesystem.writeFile takes binary data so. */
export async function toBase64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    // In slices: String.fromCharCode with a whole log file's bytes overflows the call stack.
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
}

/** Saves `data` (a Blob, or text of type `mime`) as `name`. Rejects when it could not. */
export async function saveFile(name, data, mime) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime });

    if (window.Capacitor?.isNativePlatform?.()) {
        const { Filesystem, Share } = window.Capacitor.Plugins;
        const { uri } = await Filesystem.writeFile({
            path: name,
            data: await toBase64(blob),
            directory: 'CACHE',
        });
        try {
            await Share.share({ files: [uri], dialogTitle: name });
        } catch (error) {
            // Closing the share sheet without picking an app is not a failure.
            if (!/cancel/i.test(error?.message)) throw error;
        }
        return;
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    // Firefox drops a download whose URL is revoked before it starts.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
