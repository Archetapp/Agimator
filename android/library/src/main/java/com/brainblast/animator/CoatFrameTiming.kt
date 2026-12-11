package com.brainblast.animator

/** Live coat resolution feedback. Sample after each continuously animated render, including swap delays between draws. */
internal class CoatFrameTiming {
    private var previous = 0L
    private var elapsed = 0L
    private var frames = 0
    private var fastWindows = 0
    private var level = 0
    val scale: Float get() = 1f - level * 0.125f

    fun resetWindow() {
        previous = 0
        frames = 0
        elapsed = 0
        fastWindows = 0
    }

    fun reset() {
        resetWindow()
        level = 0
    }

    fun frame(now: Long) {
        val interval = now - previous
        if (previous == 0L || interval !in 1 until 500_000_000L) {
            resetWindow()
            previous = now
            return
        }
        previous = now
        elapsed += interval
        if (++frames < 12) return
        val average = elapsed / frames
        frames = 0
        elapsed = 0
        fastWindows = if (average <= 17_500_000L) fastWindows + 1 else 0
        if (average > 20_000_000L) level = (level + 1).coerceAtMost(3)
        if (fastWindows == 10) {
            level = (level - 1).coerceAtLeast(0)
            fastWindows = 0
        }
    }
}
