package com.brainblast.animator

import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap

/**
 * The images an `image` part draws (spec components §3.6), by name. The
 * generated library registers its bundled `images/` the first time its
 * bundle loads; a host may register its own loader too. Later loaders win.
 */
object AnimatorImages {
    private val loaders = mutableListOf<(String) -> ByteArray?>()
    private val cache = HashMap<String, ImageBitmap>()

    /** Adds a loader of PNG (or any BitmapFactory format) bytes by name, asked before the ones already registered. */
    @Synchronized
    fun register(loader: (String) -> ByteArray?) {
        loaders.add(0, loader)
        cache.clear()
    }

    /** The decoded image for [name], cached, or null when no loader has it. */
    @Synchronized
    fun image(name: String): ImageBitmap? {
        if (name.isEmpty()) return null
        cache[name]?.let { return it }
        for (loader in loaders) {
            val bytes = loader(name) ?: continue
            val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: continue
            return bitmap.asImageBitmap().also { cache[name] = it }
        }
        return null
    }
}
