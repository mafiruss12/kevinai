package com.kevinia.studio.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val EditorialLight = lightColorScheme(
    primary = Color(0xFF1D4ED8),
    onPrimary = Color(0xFFFFFFFF),
    background = Color(0xFFFAF9F6),
    onBackground = Color(0xFF161614),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF161614),
    surfaceVariant = Color(0xFFF3F1EC),
    onSurfaceVariant = Color(0xFF52514B),
    outline = Color(0xFFE4E1D8)
)

private val EditorialDark = darkColorScheme(
    primary = Color(0xFF60A5FA),
    onPrimary = Color(0xFF0C1220),
    background = Color(0xFF0F1011),
    onBackground = Color(0xFFF3F2EE),
    surface = Color(0xFF161719),
    onSurface = Color(0xFFF3F2EE),
    surfaceVariant = Color(0xFF1D1F22),
    onSurfaceVariant = Color(0xFFA6A59E),
    outline = Color(0xFF27292D)
)

@Composable
fun KevinIaTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = if (darkTheme) EditorialDark else EditorialLight,
        content = content
    )
}
