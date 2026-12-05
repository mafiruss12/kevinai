package com.kevinia.studio

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.MonitorHeart
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kevinia.studio.network.ChatTurn
import com.kevinia.studio.network.KevinIaApi
import com.kevinia.studio.network.ProviderHealth
import com.kevinia.studio.ui.theme.KevinIaTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            var isDark by remember { mutableStateOf(false) }
            var signedIn by remember { mutableStateOf(false) }
            var serverUrl by remember { mutableStateOf(BuildConfig.KEVIN_API_BASE) }

            KevinIaTheme(darkTheme = isDark) {
                if (!signedIn) {
                    AnimatedLoginScreen(
                        isDark = isDark,
                        serverUrl = serverUrl,
                        onServerUrlChange = { serverUrl = it },
                        onToggleTheme = { isDark = !isDark },
                        onEnter = { signedIn = true }
                    )
                } else {
                    KevinIaWorkspace(
                        api = remember(serverUrl) { KevinIaApi(serverUrl) },
                        isDark = isDark,
                        onToggleTheme = { isDark = !isDark }
                    )
                }
            }
        }
    }
}

@Composable
private fun AnimatedLoginScreen(
    isDark: Boolean,
    serverUrl: String,
    onServerUrlChange: (String) -> Unit,
    onToggleTheme: () -> Unit,
    onEnter: () -> Unit
) {
    val colors = MaterialTheme.colorScheme
    val transition = rememberInfiniteTransition(label = "kevin_orbit")
    val angle by transition.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(tween(22000, easing = LinearEasing), RepeatMode.Restart),
        label = "orbit_angle"
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background)
    ) {
        // Motion design editorial orbital canvas
        Canvas(modifier = Modifier.fillMaxSize()) {
            val center = Offset(size.width * 0.72f, size.height * 0.25f)
            val baseR = size.minDimension * 0.22f
            for (i in 0..3) {
                val r = baseR + i * 58f
                drawArc(
                    color = if (i == 1) colors.primary.copy(alpha = 0.35f) else colors.outline,
                    startAngle = angle * if (i % 2 == 0) 1f else -0.7f,
                    sweepAngle = 235f,
                    useCenter = false,
                    topLeft = Offset(center.x - r, center.y - r),
                    size = androidx.compose.ui.geometry.Size(r * 2, r * 2),
                    style = Stroke(width = if (i == 1) 2.5f else 1.2f)
                )
            }
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(24.dp),
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "Kevin IA",
                    fontFamily = FontFamily.Serif,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Medium,
                    color = colors.onBackground
                )
                IconButton(onClick = onToggleTheme) {
                    Icon(
                        imageVector = if (isDark) Icons.Outlined.LightMode else Icons.Outlined.DarkMode,
                        contentDescription = "Changer de thème"
                    )
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text(
                    text = "ANDROID KOTLIN · ROUTEUR PYTHON GRATUIT",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = colors.onSurfaceVariant
                )
                Text(
                    text = "Votre studio IA mobile, résilient et sans limite.",
                    fontFamily = FontFamily.Serif,
                    fontSize = 34.sp,
                    lineHeight = 38.sp,
                    color = colors.onBackground
                )
                Text(
                    text = "Bascule automatique HTTP 429, 503 et timeout 15 s entre OpenRouter, Gemini, Groq, Cerebras et Mistral.",
                    fontSize = 14.sp,
                    lineHeight = 20.sp,
                    color = colors.onSurfaceVariant
                )
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(
                    value = serverUrl,
                    onValueChange = onServerUrlChange,
                    label = { Text("URL du serveur Kevin IA") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Button(
                    onClick = onEnter,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(50.dp),
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.onBackground,
                        contentColor = colors.background
                    )
                ) {
                    Text("Ouvrir le studio Kevin IA")
                }
            }

            Text(
                text = "Clés API conservées uniquement côté serveur.",
                fontSize = 11.sp,
                color = colors.onSurfaceVariant
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun KevinIaWorkspace(
    api: KevinIaApi,
    isDark: Boolean,
    onToggleTheme: () -> Unit
) {
    val colors = MaterialTheme.colorScheme
    var selectedTab by remember { mutableIntStateOf(0) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        text = if (selectedTab == 0) "Kevin IA · Chat" else "Kevin IA · État IA",
                        fontFamily = FontFamily.Serif,
                        fontSize = 20.sp
                    )
                },
                actions = {
                    IconButton(onClick = onToggleTheme) {
                        Icon(
                            imageVector = if (isDark) Icons.Outlined.LightMode else Icons.Outlined.DarkMode,
                            contentDescription = "Thème"
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = colors.surface)
            )
        },
        bottomBar = {
            NavigationBar(containerColor = colors.surface) {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    icon = { Icon(Icons.Outlined.ChatBubbleOutline, contentDescription = null) },
                    label = { Text("Chat") }
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    icon = { Icon(Icons.Outlined.MonitorHeart, contentDescription = null) },
                    label = { Text("État IA") }
                )
            }
        }
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .background(colors.background)
        ) {
            if (selectedTab == 0) {
                ChatTab(api = api)
            } else {
                HealthTab(api = api)
            }
        }
    }
}

@Composable
private fun ChatTab(api: KevinIaApi) {
    val colors = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    val turns = remember { mutableStateListOf<ChatTurn>() }
    var draft by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    Column(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (turns.isEmpty()) {
                item {
                    Column(modifier = Modifier.padding(top = 48.dp)) {
                        Text(
                            text = "Bonjour ! Posez votre question.",
                            fontFamily = FontFamily.Serif,
                            fontSize = 26.sp,
                            color = colors.onBackground
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = "Toutes les requêtes passent par votre routeur gratuit multi-fournisseurs.",
                            fontSize = 13.sp,
                            color = colors.onSurfaceVariant
                        )
                    }
                }
            }
            items(turns) { turn ->
                val isUser = turn.role == "user"
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(
                            if (isUser) colors.surfaceVariant else colors.surface,
                            RoundedCornerShape(12.dp)
                        )
                        .border(1.dp, colors.outline, RoundedCornerShape(12.dp))
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(
                        text = if (isUser) "Vous" else "Kevin IA · ${turn.providerUsed ?: "auto"} · ${turn.latencyMs} ms",
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = colors.onSurfaceVariant
                    )
                    Text(text = turn.content, fontSize = 14.sp, lineHeight = 20.sp, color = colors.onSurface)
                }
            }
        }

        if (errorMsg != null) {
            Text(
                text = errorMsg!!,
                color = MaterialTheme.colorScheme.error,
                fontSize = 12.sp,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
            )
        }

        HorizontalDivider(color = colors.outline)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(colors.surface)
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it },
                placeholder = { Text("Écrivez un message…") },
                modifier = Modifier.weight(1f),
                maxLines = 4
            )
            IconButton(
                enabled = draft.isNotBlank() && !sending,
                onClick = {
                    val prompt = draft.trim()
                    draft = ""
                    errorMsg = null
                    turns.add(ChatTurn(role = "user", content = prompt))
                    sending = true
                    scope.launch {
                        try {
                            val reply = api.sendChat(turns.toList())
                            turns.add(reply)
                        } catch (e: Exception) {
                            errorMsg = e.message ?: "Erreur réseau"
                        } finally {
                            sending = false
                        }
                    }
                }
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Envoyer")
            }
        }
    }
}

@Composable
private fun HealthTab(api: KevinIaApi) {
    val colors = MaterialTheme.colorScheme
    val scope = rememberCoroutineScope()
    var providers by remember { mutableStateOf<List<ProviderHealth>>(emptyList()) }
    var trace by remember { mutableStateOf<String?>(null) }

    fun reload() {
        scope.launch {
            runCatching { api.fetchProviders() }
                .onSuccess { providers = it }
                .onFailure { trace = it.message }
        }
    }

    LaunchedEffect(Unit) { reload() }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { reload() }) {
                    Icon(Icons.Outlined.Refresh, contentDescription = null)
                    Text(" Actualiser")
                }
                OutlinedButton(onClick = {
                    scope.launch {
                        trace = "Test bascule 429…"
                        runCatching { api.simulateFallback("429") }
                            .onSuccess {
                                trace = "OK → $it"
                                reload()
                            }
                            .onFailure { trace = "Erreur : ${it.message}" }
                    }
                }) {
                    Text("Tester bascule 429")
                }
            }
            if (trace != null) {
                Spacer(Modifier.height(6.dp))
                Text(trace!!, fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = colors.primary)
            }
        }

        items(providers) { p ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.surface, RoundedCornerShape(10.dp))
                    .border(1.dp, colors.outline, RoundedCornerShape(10.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("${p.priority}. ${p.name}", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    Text(
                        text = when (p.status) {
                            "ready" -> "Prêt"
                            "cooldown" -> "Pause"
                            else -> "Clé env."
                        },
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = if (p.status == "ready") colors.primary else colors.onSurfaceVariant
                    )
                }
                Text(
                    text = "${p.model} · ${p.avgLatencyMs?.let { "$it ms" } ?: "—"} · ${p.successCount}/${p.failureCount}",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = colors.onSurfaceVariant
                )
            }
        }
    }
}
