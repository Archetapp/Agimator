package com.brainblast.animator

import org.junit.Assert.assertEquals
import org.junit.Test

class CoatFrameTimingTest {
    @Test fun reducesAfterSustainedMissesAndRecoversMoreSlowly() {
        val timing = CoatFrameTiming()
        var time = 1L
        timing.frame(time)
        fun draw(count: Int, interval: Long) = repeat(count) {
            time += interval
            timing.frame(time)
        }

        draw(11, 33_333_333)
        assertEquals(1f, timing.scale, 0f)
        draw(1, 33_333_333)
        assertEquals(0.875f, timing.scale, 0f)
        draw(120, 33_333_333)
        assertEquals(0.625f, timing.scale, 0f)
        draw(119, 16_666_667)
        draw(1, 2_000_000_000)
        draw(119, 16_666_667)
        assertEquals(0.625f, timing.scale, 0f)
        draw(1, 16_666_667)
        assertEquals(0.75f, timing.scale, 0f)
        timing.reset()
        assertEquals(1f, timing.scale, 0f)
    }
}
