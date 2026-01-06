const { Client, GatewayIntentBits, EmbedBuilder, REST, Routes, SlashCommandBuilder } = require('discord.js');
const axios = require('axios');
const cron = require('node-cron');
require('dotenv').config();

// Configurazione
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds, 
        GatewayIntentBits.GuildMessages
    ]
});

const CHANNEL_ID = process.env.CHANNEL_ID;
const DISCORD_TOKEN = process.env.DISCORD_TOKEN;

// Fonti di notizie crypto italiane
const NEWS_SOURCES = [
    {
        name: 'CoinTelegraph Italia',
        url: 'https://it.cointelegraph.com/rss',
        type: 'rss'
    },
    {
        name: 'Criptovaluta.it',
        url: 'https://www.criptovaluta.it/feed/',
        type: 'rss'
    }
];

// Coda di notizie da inviare
let newsQueue = [];
const sentArticles = new Set();

// Funzione per pulire testo da CDATA e HTML
function cleanText(text) {
    if (!text) return '';
    return text
        .replace(/<!\[CDATA\[/g, '')
        .replace(/\]\]>/g, '')
        .replace(/<[^>]*>/g, '')
        .trim();
}

// Funzione per parsare RSS
async function fetchRSSFeed(url) {
    try {
        const response = await axios.get(url, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            timeout: 10000
        });
        
        const items = [];
        const itemRegex = /<item>(.*?)<\/item>/gs;
        const matches = response.data.matchAll(itemRegex);
        
        for (const match of matches) {
            const item = match[1];
            const title = item.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>|<title>(.*?)<\/title>/s);
            const link = item.match(/<link><!\[CDATA\[(.*?)\]\]><\/link>|<link>(.*?)<\/link>/s);
            const description = item.match(/<description><!\[CDATA\[(.*?)\]\]><\/description>|<description>(.*?)<\/description>/s);
            const pubDate = item.match(/<pubDate>(.*?)<\/pubDate>/s);
            
            if (title && link) {
                const cleanedTitle = cleanText(title[1] || title[2] || '');
                const cleanedLink = cleanText(link[1] || link[2] || '');
                const cleanedDesc = cleanText(description?.[1] || description?.[2] || '').substring(0, 300);
                
                if (cleanedLink && cleanedLink.startsWith('http')) {
                    items.push({
                        title: cleanedTitle,
                        link: cleanedLink,
                        description: cleanedDesc,
                        pubDate: pubDate ? new Date(pubDate[1]) : new Date()
                    });
                }
            }
        }
        
        return items;
    } catch (error) {
        console.error(`❌ Errore nel fetch di ${url}:`, error.message);
        return [];
    }
}

// Funzione per raccogliere notizie e aggiungerle alla coda
async function collectNews() {
    console.log('🔍 Raccolgo nuove notizie...');
    
    for (const source of NEWS_SOURCES) {
        const articles = await fetchRSSFeed(source.url);
        
        for (const article of articles) {
            if (!sentArticles.has(article.link) && !newsQueue.some(n => n.link === article.link)) {
                newsQueue.push({
                    ...article,
                    source: source.name
                });
            }
        }
    }
    
    console.log(`📊 Notizie in coda: ${newsQueue.length}`);
}

// Funzione per controllare se siamo nell'orario consentito (6:00 - 23:30 ora italiana)
function isWithinAllowedHours() {
    const now = new Date();
    const italianTime = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Rome' }));
    const hours = italianTime.getHours();
    const minutes = italianTime.getMinutes();
    
    if (hours < 6) return false;
    if (hours > 23) return false;
    if (hours === 23 && minutes > 30) return false;
    
    return true;
}

// Funzione per inviare una singola notizia
async function sendSingleNews() {
    if (!isWithinAllowedHours()) {
        console.log('⏰ Fuori orario (6:00-23:30), notizia rimandata');
        return;
    }
    
    if (newsQueue.length === 0) {
        console.log('ℹ️  Coda vuota, raccolgo nuove notizie...');
        await collectNews();
        
        if (newsQueue.length === 0) {
            console.log('ℹ️  Nessuna nuova notizia disponibile');
            return;
        }
    }
    
    const article = newsQueue.shift();
    
    try {
        const channel = await client.channels.fetch(CHANNEL_ID);
        if (!channel) {
            console.error('❌ Canale non trovato!');
            return;
        }
        
        const emojis = ['📰', '💰', '📈', '🚀', '💎', '⚡', '🔥', '📊'];
        const randomEmoji = emojis[Math.floor(Math.random() * emojis.length)];
        
        // Messaggio con titolo completo e link
        const messageText = `${randomEmoji} **${article.title}**\n\n👇 Clicca sul link qui sotto per leggere l'articolo completo!\n🔗 ${article.link}`;
        
        const embed = new EmbedBuilder()
            .setColor('#F7931A')
            .setDescription(article.description || 'Scopri di più leggendo l\'articolo completo')
            .setFooter({ text: `Fonte: ${article.source}` })
            .setTimestamp(article.pubDate);
        
        await channel.send({ 
            content: messageText,
            embeds: [embed] 
        });
        
        sentArticles.add(article.link);
        console.log(`✅ Inviato: ${article.title.substring(0, 50)}...`);
        
        if (sentArticles.size > 200) {
            const articlesArray = Array.from(sentArticles);
            sentArticles.clear();
            articlesArray.slice(-100).forEach(article => sentArticles.add(article));
        }
        
    } catch (error) {
        console.error('❌ Errore invio notizia:', error.message);
    }
}

// Registra i comandi slash
async function registerCommands() {
    const commands = [
        new SlashCommandBuilder()
            .setName('crypto')
            .setDescription('Invia subito una notizia crypto'),
        new SlashCommandBuilder()
            .setName('queue')
            .setDescription('Mostra quante notizie sono in coda')
    ].map(command => command.toJSON());

    const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);

    try {
        console.log('🔄 Registro i comandi slash...');
        await rest.put(
            Routes.applicationCommands(client.user.id),
            { body: commands }
        );
        console.log('✅ Comandi slash registrati con successo');
    } catch (error) {
        console.error('❌ Errore nella registrazione dei comandi:', error);
    }
}

// Eventi bot
client.once('clientReady', async () => {
    console.log(`✅ Bot attivo come ${client.user.tag}`);
    console.log(`📡 Monitorando il canale: ${CHANNEL_ID}`);
    console.log(`⏰ Invio notizie ogni 30 minuti (6:00-23:30 ora italiana)`);
    console.log(`⌨️  Usa /crypto per testare manualmente\n`);
    
    // Registra i comandi slash
    await registerCommands();
    
    // Raccogli notizie all'avvio
    await collectNews();
    
    // Test: invia una notizia dopo 5 secondi per verificare che funzioni
    setTimeout(() => {
        console.log('\n🧪 Test invio notizia...');
        sendSingleNews();
    }, 5000);
    
    // Invia una notizia ogni 30 minuti (ai minuti :00 e :30)
    cron.schedule('0,30 * * * *', () => {
        const now = new Date().toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome' });
        console.log(`\n⏰ [${now}] Invio notizia programmato...`);
        sendSingleNews();
    }, {
        timezone: "Europe/Rome"
    });
    
    // Raccogli nuove notizie ogni 2 ore
    cron.schedule('0 */2 * * *', () => {
        console.log('\n🔄 Aggiornamento notizie...');
        collectNews();
    }, {
        timezone: "Europe/Rome"
    });
});

// Gestione comandi slash
client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    console.log(`📨 Comando ricevuto: /${interaction.commandName} da ${interaction.user.tag}`);

    if (interaction.commandName === 'crypto') {
        await interaction.reply('🔄 Invio una notizia crypto...');
        await sendSingleNews();
    }

    if (interaction.commandName === 'queue') {
        await interaction.reply(`📊 Ci sono ${newsQueue.length} notizie in coda`);
    }
});

// Gestione errori
client.on('error', error => {
    console.error('❌ Errore Discord client:', error);
});

process.on('unhandledRejection', error => {
    console.error('❌ Unhandled promise rejection:', error);
});

// Login
client.login(DISCORD_TOKEN);