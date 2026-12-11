package com.brainblast.animator

data class Scene3DFrameSample(val phases: Map<String, Double>, val counters: Map<String, Int>)

/** GL-thread producer. Samples may be copied from another thread. */
class Scene3DFrameProfiler(private val capacity: Int = 120) {
    init { require(capacity > 0) }

    private class Span(val phase: String, var start: Long)
    private val ring = ArrayDeque<Scene3DFrameSample>()
    private val stack = ArrayDeque<Span>()
    private var phases: MutableMap<String, Double>? = null
    private var counters: MutableMap<String, Int>? = null
    private var start = 0L

    fun samples(): List<Scene3DFrameSample> = synchronized(ring) {
        ring.map { Scene3DFrameSample(it.phases.toMap(), it.counters.toMap()) }
    }

    internal fun beginFrame() {
        phases = mutableMapOf()
        counters = mutableMapOf()
        stack.clear()
        start = System.nanoTime()
    }

    internal fun endFrame() {
        val phases = phases ?: return
        phases["total"] = (System.nanoTime() - start) / 1e6
        val sample = Scene3DFrameSample(phases, checkNotNull(counters))
        synchronized(ring) {
            if (ring.size == capacity) ring.removeFirst()
            ring.addLast(sample)
        }
        this.phases = null
        counters = null
    }

    internal fun begin(phase: String) {
        if (phases == null) return
        val now = System.nanoTime()
        accrue(now)
        stack.addLast(Span(phase, now))
    }

    internal fun end() {
        if (stack.isEmpty()) return
        val now = System.nanoTime()
        accrue(now)
        stack.removeLast()
        stack.lastOrNull()?.start = now
    }

    private fun accrue(now: Long) {
        val span = stack.lastOrNull() ?: return
        val phases = phases ?: return
        phases[span.phase] = (phases[span.phase] ?: 0.0) + (now - span.start) / 1e6
    }

    internal fun count(name: String, amount: Int = 1) {
        val counters = counters ?: return
        counters[name] = (counters[name] ?: 0) + amount
    }
}
