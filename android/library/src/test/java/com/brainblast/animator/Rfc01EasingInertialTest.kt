package com.brainblast.animator

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI

class Rfc01EasingInertialTest {
    @Test
    fun springBounceAndStepsMatchReferenceEvaluator() {
        val under = Easing.parse("springBounce(0.5, 0.25)")
        assertEquals(0.8424412483829118, under.progress(0.2, 1.0), 1e-6)

        val underVel = Easing.parse("springBounce(0.5, 0.25, 4)")
        assertEquals(0.7720697197021651, underVel.progress(0.15, 1.0), 1e-6)

        val crit = Easing.parse("springBounce(0.4, 0)")
        assertEquals(0.9029241257266715, crit.progress(0.25, 1.0), 1e-6)

        val over = Easing.parse("springBounce(0.4, -0.4, 3)")
        assertEquals(0.7017163392908374, over.progress(0.2, 1.0), 1e-6)
        assertTrue(over.progress(0.5, 200.0).isFinite())

        val stepsEnd = Easing.parse("steps(4)")
        assertEquals(0.5, stepsEnd.progress(0.6, 1.0), 1e-9)
        assertEquals(0.0, stepsEnd.progress(0.0, 1.0), 1e-9)
        assertEquals(1.0, stepsEnd.progress(1.0, 1.0), 1e-9)

        val stepsStart = Easing.parse("steps(4, start)")
        assertEquals(0.75, stepsStart.progress(0.6, 1.0), 1e-9)

        assertThrows(EasingException::class.java) { Easing.parse("springBounce(0.4, 1)") }
        assertThrows(EasingException::class.java) { Easing.parse("steps(0)") }
    }

    @Test
    fun inertialDecayAndBindingSpringBounceMatchReference() {
        val (offset, velocity, settled) = ComponentBindings.inertialDecay(100.0, -40.0, 0.06, 0.2)
        assertEquals(55.24702765275122, offset, 1e-6)
        assertEquals(-832.2754973536432, velocity, 1e-4)
        assertFalse(settled)

        val (endOffset, _, endSettled) = ComponentBindings.inertialDecay(100.0, -40.0, 0.2, 0.2)
        assertEquals(0.0, endOffset, 1e-9)
        assertTrue(endSettled)

        val spring = ComponentBindings.resolveBindingSpring(Json.Str("springBounce(0.4, 0.2)"))
        assertNotNull(spring)
        assertEquals((2.0 * PI) / 0.4, spring!!.omega, 1e-6)
        assertEquals(0.8, spring.zeta, 1e-6)
    }
}
