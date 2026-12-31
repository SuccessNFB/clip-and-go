// Catalogue Lemo-Opuscar embarqué (généré par scripts/generate-opuscar.mjs — ne pas éditer à la main).
// Source : https://github.com/lemomo-ai/lemo-opuscar (MIT), 99 directions artistiques.
// Chaque entrée reprend le style.json du dépôt + la palette de couleur lue dans son STYLE.md.

export interface OpuscarPalette {
  accent: string;
  paper: string;
  ink: string;
  swatch: string[];
}

export interface OpuscarStyle {
  slug: string;
  num: string;
  name: string;
  category: string;
  line: string;
  uses: string[];
  needs?: string[];
  palette: OpuscarPalette | null;
}

export const OPUSCAR_SOURCE = {
  repo: "https://github.com/lemomo-ai/lemo-opuscar",
  license: "MIT",
  version: "2026-11-26",
} as const;

export const OPUSCAR_STYLES: OpuscarStyle[] = [
 {
  "slug": "caption-news",
  "num": "01",
  "name": "Caption News",
  "category": "Edit & Documentary",
  "line": "America lost 1.3 million bee colonies, yet the count rose 6 %: a news short that works with the sound off.",
  "uses": [
   "Social news",
   "Report explainers",
   "Data shorts"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "newsreel",
  "num": "02",
  "name": "1920s Newsreel",
  "category": "Edit & Documentary",
  "line": "1926: the papers say the Charleston will ruin America's knees; at Ford's own picnic the kids dance it anyway.",
  "uses": [
   "History stories",
   "Fads & eras",
   "Anniversaries"
  ],
  "needs": [],
  "palette": {
   "accent": "#EFEBE2",
   "paper": "#F3EEE4",
   "ink": "#9E978A",
   "swatch": [
    "#F3EEE4",
    "#D6CFC0",
    "#D9D4CA",
    "#9E978A"
   ]
  }
 },
 {
  "slug": "countdown",
  "num": "03",
  "name": "Live Countdown Split-screen",
  "category": "Edit & Documentary",
  "line": "The last minute of the Artemis II launch, uncut: one cell opens to nine, and they merge into one at ignition.",
  "uses": [
   "Launches",
   "Countdowns",
   "Live events"
  ],
  "needs": [],
  "palette": {
   "accent": "#FF5B1F",
   "paper": "#F2F5F7",
   "ink": "#06080A",
   "swatch": [
    "#06080A",
    "#0B0E11",
    "#F2F5F7",
    "#7C878D"
   ]
  }
 },
 {
  "slug": "city-symphony",
  "num": "04",
  "name": "City Symphony",
  "category": "Edit & Documentary",
  "line": "One day in New York in time-lapse: rivers of light, a grid on the sixteenths, 1899 beside today.",
  "uses": [
   "City films",
   "Music montages",
   "Openers"
  ],
  "needs": [],
  "palette": {
   "accent": "#D9772F",
   "paper": "#EDE8DF",
   "ink": "#000000",
   "swatch": [
    "#EDE8DF",
    "#B0AAA0",
    "#D9772F",
    "#000000"
   ]
  }
 },
 {
  "slug": "visual-investigation",
  "num": "05",
  "name": "Visual Investigation",
  "category": "Edit & Documentary",
  "line": "Newsreel, photos, testimony and the 1937 inquiry on one clock: five sources point to the same spot.",
  "uses": [
   "Reconstructions",
   "Fact-checks",
   "Incident reports"
  ],
  "needs": [],
  "palette": {
   "accent": "#FF4A2E",
   "paper": "#ECEAE4",
   "ink": "#0B0C0E",
   "swatch": [
    "#0B0C0E",
    "#141619",
    "#2E3238",
    "#ECEAE4"
   ]
  }
 },
 {
  "slug": "kino-montage",
  "num": "06",
  "name": "Constructivist Montage",
  "category": "Edit & Documentary",
  "line": "The Empire State's 1931 brochure credits its builders; the site film and Hine's photos answer: 2,500 a day.",
  "uses": [
   "Industry histories",
   "Milestones",
   "Collective effort"
  ],
  "needs": [],
  "palette": {
   "accent": "#D52B1E",
   "paper": "#EDE4D0",
   "ink": "#141210",
   "swatch": [
    "#D52B1E",
    "#141210",
    "#EDE4D0"
   ]
  }
 },
 {
  "slug": "telestrator",
  "num": "07",
  "name": "Sports Telestrator",
  "category": "Edit & Documentary",
  "line": "Down 3–0 at half-time, Fenerbahçe scored three in 12 minutes: freeze, draw, split screen, shot map.",
  "uses": [
   "Sports analysis",
   "Match recaps",
   "Coaching"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "news-package",
  "num": "08",
  "name": "Broadcast News Package",
  "category": "Edit & Documentary",
  "line": "Four AI stories from one week in a full on-air package: rundown, headline strap, price board, spec card.",
  "uses": [
   "News round-ups",
   "Bulletins",
   "Market updates"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "crayon-book",
  "num": "09",
  "name": "Crayon Picture Book",
  "category": "Painting & Illustration",
  "line": "The moon can't sleep, so a little girl climbs onto the roof to sing it a lullaby.",
  "uses": [
   "Picture books",
   "Bedtime stories",
   "Kids' learning"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "watercolor",
  "num": "10",
  "name": "Watercolor Brush",
  "category": "Painting & Illustration",
  "line": "Follow the rain from Australia's red desert heart to its green coast in one unbroken painted walk.",
  "uses": [
   "Nature documentary",
   "Travel",
   "Science explainers"
  ],
  "needs": [],
  "palette": {
   "accent": "#D9632E",
   "paper": "#F3E2C8",
   "ink": "#4E6E3C",
   "swatch": [
    "#F3E2C8",
    "#9FB4C4",
    "#5F7486",
    "#C8442A"
   ]
  }
 },
 {
  "slug": "impasto",
  "num": "11",
  "name": "Impasto Oil Painting",
  "category": "Painting & Illustration",
  "line": "In a grey, rainy square one red umbrella opens, and a waltz paints the whole plaza in colour.",
  "uses": [
   "Music videos",
   "Art & culture",
   "Emotional ads"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "urban-sketch",
  "num": "12",
  "name": "Urban Sketch · Pen & Wash",
  "category": "Painting & Illustration",
  "line": "A park that is only a pen sketch; wherever the wind carries her straw hat, colour follows.",
  "uses": [
   "City & travel",
   "Architecture",
   "Lifestyle brands"
  ],
  "needs": [],
  "palette": {
   "accent": "#C9573F",
   "paper": "#BCD0DC",
   "ink": "#7FA04A",
   "swatch": [
    "#C3C96F",
    "#7FA04A",
    "#9FBCD6",
    "#D8C6A0"
   ]
  }
 },
 {
  "slug": "colored-pencil",
  "num": "13",
  "name": "Colored-Pencil Science Illustration",
  "category": "Painting & Illustration",
  "line": "Do trees feed each other? A pencil drawing sinks below the grass, follows one grain of sugar along a fungal thread to the next tree, and pulls back over a whole wood joined underground.",
  "uses": [
   "Natural-science cutaways",
   "Picture-book explainers",
   "Hidden structures and processes"
  ],
  "needs": [],
  "palette": {
   "accent": "#4D3018",
   "paper": "#F8F4EA",
   "ink": "#4D3018",
   "swatch": [
    "#F8F4EA",
    "#8DAA45",
    "#5E8A3A",
    "#B3D4E6"
   ]
  }
 },
 {
  "slug": "one-line",
  "num": "14",
  "name": "One-line Drawing",
  "category": "Sketch & Board",
  "line": "One unbroken line draws a whole life, then the pen passes to a child.",
  "uses": [
   "Brand stories",
   "Life milestones",
   "Minimal ads"
  ],
  "needs": [],
  "palette": {
   "accent": "#1D1A17",
   "paper": "#1D1A17",
   "ink": "#1D1A17",
   "swatch": [
    "#1D1A17"
   ]
  }
 },
 {
  "slug": "whiteboard",
  "num": "15",
  "name": "Whiteboard Explainer",
  "category": "Sketch & Board",
  "line": "How your phone knows where you are: GPS, atomic clocks, and the 38 microseconds relativity adds every day.",
  "uses": [
   "Explainers",
   "Online courses",
   "Science"
  ],
  "needs": [],
  "palette": {
   "accent": "#1F8A8A",
   "paper": "#D97757",
   "ink": "#23262C",
   "swatch": [
    "#23262C",
    "#2A5CB3",
    "#D97757",
    "#2E8B57"
   ]
  }
 },
 {
  "slug": "chalkboard",
  "num": "16",
  "name": "Chalkboard",
  "category": "Sketch & Board",
  "line": "Chalk writes a popular claim about two characters, wipes it, and traces 射 back three thousand years.",
  "uses": [
   "Word origins",
   "Myth-busting",
   "Lessons"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "sketchnote",
  "num": "17",
  "name": "Sketchnote",
  "category": "Sketch & Board",
  "line": "One bee makes 1/12 of a teaspoon of honey in her life; the pen follows one yellow drop from flower to jar until the whole page is a poster.",
  "uses": [
   "Lecture notes",
   "Science explainers",
   "One-page summaries"
  ],
  "needs": [],
  "palette": {
   "accent": "#F5AA00",
   "paper": "#FBFAF6",
   "ink": "#1E1E22",
   "swatch": [
    "#FBFAF6",
    "#1E1E22",
    "#5B5852",
    "#F5AA00"
   ]
  }
 },
 {
  "slug": "stick-explainer",
  "num": "18",
  "name": "Stick-figure Explainer",
  "category": "Sketch & Board",
  "line": "A chain of hands from you to a stranger: tested with letters in 1967, explained by rings that outgrow the Earth, closed around the globe.",
  "uses": [
   "Science explainers",
   "Networks & social ideas",
   "Data comparisons"
  ],
  "needs": [],
  "palette": {
   "accent": "#EB4A2A",
   "paper": "#F3F0EA",
   "ink": "#24242C",
   "swatch": [
    "#F3F0EA",
    "#24242C",
    "#9C978C",
    "#E2DDD2"
   ]
  }
 },
 {
  "slug": "ipad-sketch",
  "num": "19",
  "name": "Tablet Sketch Explainer",
  "category": "Sketch & Board",
  "line": "The coffee in your cup turns into a red cherry, then walks back to the cup: ripening, drying, roasting and grinding, one colour change at a time on a single pencil page.",
  "uses": [
   "Food & drink explainers",
   "Craft and how-to",
   "Lifestyle science"
  ],
  "needs": [],
  "palette": {
   "accent": "#F1C04F",
   "paper": "#F3EADB",
   "ink": "#43362E",
   "swatch": [
    "#F3EADB",
    "#43362E",
    "#A8998A",
    "#DC6A4C"
   ]
  }
 },
 {
  "slug": "marker-paper",
  "num": "20",
  "name": "Marker on Paper",
  "category": "Sketch & Board",
  "line": "A felt-tip marker works out how far the horizon is from a beach, then shows that climbing a hundred times higher only lets you see ten times farther.",
  "uses": [
   "Worked problems",
   "Science explainers",
   "Lessons"
  ],
  "needs": [],
  "palette": {
   "accent": "#E23B2E",
   "paper": "#FAF9F5",
   "ink": "#1B1C20",
   "swatch": [
    "#FAF9F5",
    "#1B1C20",
    "#E23B2E",
    "#2456D6"
   ]
  }
 },
 {
  "slug": "ink-wash",
  "num": "21",
  "name": "Chinese Ink Wash",
  "category": "Traditional Crafts",
  "line": "A swordsman crosses the river on the water and splits the current with a single stroke.",
  "uses": [
   "Wuxia",
   "Cultural brands",
   "Poetry"
  ],
  "needs": [],
  "palette": {
   "accent": "#B02E22",
   "paper": "#B02E22",
   "ink": "#B02E22",
   "swatch": [
    "#B02E22"
   ]
  }
 },
 {
  "slug": "shadow-puppet",
  "num": "22",
  "name": "Shadow Puppetry",
  "category": "Traditional Crafts",
  "line": "Ten suns scorch the earth until the archer Hou Yi draws his bow, told with leather puppets on a lit screen.",
  "uses": [
   "Myths & folklore",
   "Heritage",
   "Festivals"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "ukiyoe",
  "num": "23",
  "name": "Ukiyo-e",
  "category": "Traditional Crafts",
  "line": "A traveller walks toward a distant mountain; every shot is a woodblock print, a great wave at the climax, the mountain and the whole scroll at the end.",
  "uses": [
   "Travel",
   "Japanese culture",
   "Poetry"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "papercut-red",
  "num": "24",
  "name": "Red Paper-cut",
  "category": "Traditional Crafts",
  "line": "On New Year's Eve the beast Nian comes to town, and one girl's giant paper-cut lights up the village to scare it off.",
  "uses": [
   "Lunar New Year",
   "Festive greetings",
   "Folk tales"
  ],
  "needs": [],
  "palette": {
   "accent": "#C8102E",
   "paper": "#D7261E",
   "ink": "#C8102E",
   "swatch": [
    "#D2201F",
    "#C8102E",
    "#D7261E"
   ]
  }
 },
 {
  "slug": "paper-lantern",
  "num": "25",
  "name": "Paper-cut Lightbox",
  "category": "Traditional Crafts",
  "line": "An old night train makes its last run, from a snowy mountain halt through a long tunnel to the sea, its lit windows going out one by one at the end of the line.",
  "uses": [
   "Journeys and travel",
   "Farewells and anniversaries",
   "Places and their stories"
  ],
  "needs": [],
  "palette": {
   "accent": "#FFB862",
   "paper": "#F0C890",
   "ink": "#0A1330",
   "swatch": [
    "#0A1330",
    "#6A86C2",
    "#3F5A92",
    "#0E1532"
   ]
  }
 },
 {
  "slug": "stained-glass",
  "num": "26",
  "name": "Stained Glass",
  "category": "Traditional Crafts",
  "line": "Sunlight crosses a cathedral window from dawn to dusk, waking each pane of a knight-and-dragon tale.",
  "uses": [
   "Legends",
   "Heritage",
   "Holiday stories"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "gilded-illumination",
  "num": "27",
  "name": "Gilded Illumination",
  "category": "Traditional Crafts",
  "line": "In a painted world where only gold shines, the sun goes out; a girl carries the last lamp up the mountain and gives it its light back.",
  "uses": [
   "Fables and picture-book stories",
   "Holiday and festival shorts",
   "Brand and origin stories"
  ],
  "needs": [],
  "palette": {
   "accent": "#C8321F",
   "paper": "#EFE2C4",
   "ink": "#2A1A10",
   "swatch": [
    "#22379A",
    "#C8321F",
    "#3F8F7A",
    "#D97A8A"
   ]
  }
 },
 {
  "slug": "risograph",
  "num": "28",
  "name": "Risograph Print",
  "category": "Print & Printmaking",
  "line": "A Sunday-morning bike ride through the city — bakery, park, riverside — each stop adding an ink until three misregistered plates overprint.",
  "uses": [
   "Indie brands",
   "Zines",
   "Lifestyle"
  ],
  "needs": [],
  "palette": {
   "accent": "#0078BF",
   "paper": "#FF7477",
   "ink": "#00838A",
   "swatch": [
    "#0078BF",
    "#FFE800",
    "#FF48B0",
    "#00838A"
   ]
  }
 },
 {
  "slug": "halftone-dossier",
  "num": "29",
  "name": "Halftone Dossier",
  "category": "Print & Printmaking",
  "line": "A chubby orange cat stands trial for testing gravity and 4 a.m. parkour, and walks free.",
  "uses": [
   "Humour",
   "Pet content",
   "Social shorts"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "woodcut",
  "num": "30",
  "name": "Woodcut Print",
  "category": "Print & Printmaking",
  "line": "A village spends a whole winter casting one bell; the first time it rings, the snow stops.",
  "uses": [
   "Folk tales",
   "Craft brands",
   "Book trailers"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "engraving",
  "num": "31",
  "name": "Copperplate Engraving",
  "category": "Print & Printmaking",
  "line": "A natural-history plate engraves itself: the burin cuts the copper, the bee builds up line by line, and a watercolour wash brings it to life.",
  "uses": [
   "Museum labels",
   "Science explainers",
   "Brand heritage"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "silkscreen-poster",
  "num": "32",
  "name": "Silkscreen Travel Poster",
  "category": "Print & Printmaking",
  "line": "A traveller crosses the world one full-bleed screen print at a time, a ticket stub counting the distance from home, until the far side turns into the way back.",
  "uses": [
   "Destination guides",
   "Tourism",
   "Event posters"
  ],
  "needs": [],
  "palette": {
   "accent": "#FBE6B4",
   "paper": "#E8F0F2",
   "ink": "#1E3B3F",
   "swatch": [
    "#F6CD98",
    "#EE9A73",
    "#9A7FA8",
    "#3E7079"
   ]
  }
 },
 {
  "slug": "printed-long-take",
  "num": "33",
  "name": "Scratchboard Long Take",
  "category": "Print & Printmaking",
  "line": "Red-crowned cranes in a Hokkaido valley, one scratchboard take, counted back from 33 to 1,927.",
  "uses": [
   "Journeys",
   "Wildlife",
   "Landscapes"
  ],
  "needs": [],
  "palette": {
   "accent": "#DFA443",
   "paper": "#EDE5CD",
   "ink": "#16171B",
   "swatch": [
    "#16171B",
    "#EDE5CD",
    "#C4332B",
    "#DFA443"
   ]
  }
 },
 {
  "slug": "pop-art",
  "num": "34",
  "name": "Pop Art",
  "category": "Print & Printmaking",
  "line": "Almost every banana in the shops is one plant, copied: a wall of identical prints, an old banana eaten black by dots, and a wave of colour that turns into many bananas.",
  "uses": [
   "Everyday-object explainers",
   "Brand and product posters",
   "Small data stories"
  ],
  "needs": [],
  "palette": {
   "accent": "#FFD21F",
   "paper": "#F8F2E2",
   "ink": "#141414",
   "swatch": [
    "#E4232B",
    "#FFD21F",
    "#1E62B0",
    "#141414"
   ]
  }
 },
 {
  "slug": "vintage-collage",
  "num": "35",
  "name": "Vintage Engraving Collage",
  "category": "Print & Printmaking",
  "line": "A 1918 airmail sheet printed with its plane upside down: bought for $24, cut up and scattered, and number 66 is still missing.",
  "uses": [
   "The history of an object",
   "Magazine-style explainers on ideas and society",
   "Archive and collecting stories"
  ],
  "needs": [],
  "palette": {
   "accent": "#E1AB3B",
   "paper": "#F6EEDB",
   "ink": "#221C17",
   "swatch": [
    "#ECDFC2",
    "#F6EEDB",
    "#221C17",
    "#C65F3A"
   ]
  }
 },
 {
  "slug": "swiss-motion",
  "num": "36",
  "name": "Swiss Motion Graphics",
  "category": "Graphic & Type",
  "line": "A concert poster lays itself out by five Swiss design rules; the fifth is to break just one.",
  "uses": [
   "Brand identity",
   "Events",
   "Design education"
  ],
  "needs": [],
  "palette": {
   "accent": "#FF5A00",
   "paper": "#FFFFFF",
   "ink": "#111111",
   "swatch": [
    "#EAE9E5",
    "#FFFFFF",
    "#111111",
    "#E30613"
   ]
  }
 },
 {
  "slug": "spy-titles",
  "num": "37",
  "name": "60s Spy Title Sequence",
  "category": "Graphic & Type",
  "line": "Opening titles for an imaginary 1964 spy film: a chase for a stolen key until the shapes lock into the title.",
  "uses": [
   "Title sequences",
   "Event openers",
   "Trailers"
  ],
  "needs": [],
  "palette": {
   "accent": "#F07A28",
   "paper": "#ECE6D6",
   "ink": "#1B1714",
   "swatch": [
    "#1B1714",
    "#EFE4C9",
    "#D23A22",
    "#E2A52A"
   ]
  }
 },
 {
  "slug": "art-deco",
  "num": "38",
  "name": "Art Deco",
  "category": "Graphic & Type",
  "line": "A grand hotel, 1930: a bellboy races lifts and revolving doors to deliver one letter before midnight.",
  "uses": [
   "Luxury & hospitality",
   "Galas",
   "Invitations"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "pictogram-motion",
  "num": "39",
  "name": "Pictogram Motion",
  "category": "Graphic & Type",
  "line": "A yellow umbrella left on a bus waits out a sunny day on the lost-property shelf, then opens with 312 others when the storm comes back: objects, vehicles, weather and signs as beat-locked geometric pictograms.",
  "uses": [
   "Public services and city stories",
   "Brand and event identity films",
   "Explainers told through signs and objects"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "bauhaus-shapes",
  "num": "40",
  "name": "Bauhaus Shapes",
  "category": "Graphic & Type",
  "line": "One dot doubles every ten years: 128 after seventy, 6.02 without compounding, and the last ten years are worth all the rest.",
  "uses": [
   "Finance and economics explainers",
   "Mechanisms and principles",
   "Titles and chapter cards"
  ],
  "needs": [],
  "palette": {
   "accent": "#F4E04D",
   "paper": "#F8F7F3",
   "ink": "#161C3A",
   "swatch": [
    "#F8F7F3",
    "#0E9F7A",
    "#2138C8",
    "#F4E04D"
   ]
  }
 },
 {
  "slug": "flat-space-explainer",
  "num": "41",
  "name": "Scale Zoom Explainer",
  "category": "Graphic & Type",
  "line": "A little probe whose eye is a zoom lens fires a dotted sight line at each next stop and takes us from the Milky Way down to a virus.",
  "uses": [
   "Science explainers",
   "Scale and size",
   "Classroom"
  ],
  "needs": [],
  "palette": {
   "accent": "#FF6B5E",
   "paper": "#FF6B5E",
   "ink": "#1D2052",
   "swatch": [
    "#1D2052",
    "#252A63",
    "#30367C",
    "#4D7CFE"
   ]
  }
 },
 {
  "slug": "text-flash-cuts",
  "num": "42",
  "name": "Text Flash Cuts",
  "category": "Graphic & Type",
  "line": "A letter, a phone call, a wall of windows, thirteen steps: the girl who told him not to look back is always one step closer, until she turns her head.",
  "uses": [
   "Suspense & drama trailers",
   "Title sequences",
   "Manifesto films"
  ],
  "needs": [
   "image-generation"
  ],
  "palette": {
   "accent": "#D4162B",
   "paper": "#F2EFE8",
   "ink": "#0A0A0C",
   "swatch": [
    "#D4162B",
    "#0A0A0C",
    "#F2EFE8",
    "#8D8A84"
   ]
  }
 },
 {
  "slug": "silhouette-rhythm",
  "num": "43",
  "name": "Silhouette Rhythm",
  "category": "Graphic & Type",
  "line": "A flock of flamingos moves on every beat, and one young bird is always half a beat late; the ripples the others left on the water teach it the beat.",
  "uses": [
   "Music videos",
   "Sports and team films",
   "Nature and festival openers"
  ],
  "needs": [],
  "palette": {
   "accent": "#FFB347",
   "paper": "#FFF6DC",
   "ink": "#090307",
   "swatch": [
    "#090307",
    "#FFF6DC",
    "#FFB347",
    "#FC4D2B"
   ]
  }
 },
 {
  "slug": "blueprint",
  "num": "44",
  "name": "Blueprint",
  "category": "Line Diagrams",
  "line": "An inventor's blueprint draws, explodes and assembles a cloud-catching machine, and its revision cloud starts to rain.",
  "uses": [
   "Engineering",
   "Hardware launches",
   "Tech explainers"
  ],
  "needs": [],
  "palette": {
   "accent": "#0F2350",
   "paper": "#E7F0F9",
   "ink": "#0D1116",
   "swatch": [
    "#18336B",
    "#2A58A6",
    "#E7F0F9",
    "#0D1116"
   ]
  }
 },
 {
  "slug": "iso-infographic",
  "num": "45",
  "name": "Isometric Infographic",
  "category": "Line Diagrams",
  "line": "A coffee's journey from the plantation to your hands, across one isometric world.",
  "uses": [
   "Process explainers",
   "Supply chains",
   "Annual reports"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "teardown",
  "num": "46",
  "name": "Exploded Teardown",
  "category": "Line Diagrams",
  "line": "Half an open-source keyboard comes apart in one orbit, down to the chip, then closes with its real dimensions.",
  "uses": [
   "Hardware launches",
   "Product pages",
   "Spec explainers"
  ],
  "needs": [],
  "palette": {
   "accent": "#FF6B3D",
   "paper": "#F1EFE9",
   "ink": "#0D0E10",
   "swatch": [
    "#34363A",
    "#0D0E10",
    "#F1EFE9",
    "#FF6B3D"
   ]
  }
 },
 {
  "slug": "hardcore-info",
  "num": "47",
  "name": "Line-Art Cutaway",
  "category": "Line Diagrams",
  "line": "A phone loses signal when held by the corner; taken apart, its metal frame turns out to be the antenna, cut into pieces your hand can bridge.",
  "uses": [
   "Hardware explainers",
   "Product engineering",
   "Science education"
  ],
  "needs": [],
  "palette": {
   "accent": "#DCDCD8",
   "paper": "#FBFBF9",
   "ink": "#141414",
   "swatch": [
    "#F6F5F0",
    "#141414",
    "#5A5955",
    "#FBFBF9"
   ]
  }
 },
 {
  "slug": "precise-mechanism",
  "num": "48",
  "name": "Color-Coded Mechanism",
  "category": "Line Diagrams",
  "line": "A watch with no battery is cut open: its three systems are dyed one by one, the train races when the escapement is pulled out, and one slowed tick lets it all out again.",
  "uses": [
   "How machines work",
   "Product and engineering explainers",
   "Science teaching"
  ],
  "needs": [],
  "palette": {
   "accent": "#E8472A",
   "paper": "#F3F0EA",
   "ink": "#25282D",
   "swatch": [
    "#F3F0EA",
    "#DDD8CF",
    "#25282D",
    "#E6B94F"
   ]
  }
 },
 {
  "slug": "instruction-manual",
  "num": "49",
  "name": "Instruction Manual Art",
  "category": "Line Diagrams",
  "line": "Two first-timers build a crib from a flat-pack manual, ten steps on one 45° page; step ten was never in the manual.",
  "uses": [
   "Assembly and set-up guides",
   "Safety instructions",
   "Product onboarding"
  ],
  "needs": [],
  "palette": {
   "accent": "#F7D35A",
   "paper": "#FFFFFF",
   "ink": "#1E1D1B",
   "swatch": [
    "#F4F1EA",
    "#1E1D1B",
    "#FFFFFF",
    "#ECE8DF"
   ]
  }
 },
 {
  "slug": "pen-plotter",
  "num": "50",
  "name": "Pen Plotter",
  "category": "Line Diagrams",
  "line": "At night under a desk lamp, a pen plotter draws Mount Qomolangma from real elevation data with four pens, and writes its height last.",
  "uses": [
   "Maps and terrain",
   "Measurements and records",
   "Generative and data drawings"
  ],
  "needs": [],
  "palette": {
   "accent": "#CC221A",
   "paper": "#F1ECDF",
   "ink": "#16161C",
   "swatch": [
    "#16161C",
    "#763C1A",
    "#686662",
    "#CC221A"
   ]
  }
 },
 {
  "slug": "assembly-line-diagram",
  "num": "51",
  "name": "Assembly-Line Diagram",
  "category": "Line Diagrams",
  "line": "A body cut open as a factory that runs backwards: a 12:30 sandwich is taken apart station by station, and six hours later it runs for the bus.",
  "uses": [
   "How a process works",
   "Biology and medicine",
   "Supply chains and pipelines"
  ],
  "needs": [],
  "palette": {
   "accent": "#F3B23A",
   "paper": "#FBF7EE",
   "ink": "#1D2030",
   "swatch": [
    "#F2ECE0",
    "#1D2030",
    "#24345A",
    "#FBF7EE"
   ]
  }
 },
 {
  "slug": "rubber-hose",
  "num": "52",
  "name": "1930s Rubber Hose Cartoon",
  "category": "Cartoons",
  "line": "A coffee cup chases a runaway sugar cube around the kitchen, 1930s-cartoon style.",
  "uses": [
   "Food & drink",
   "Retro ads",
   "Kids"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "cel-anime-80s",
  "num": "53",
  "name": "80s Cel Anime",
  "category": "Cartoons",
  "line": "A courier girl rides through a rain-soaked neon city to deliver a tape before the dawn launch.",
  "uses": [
   "Music videos",
   "Game trailers",
   "Nostalgia"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "scifi-toon",
  "num": "54",
  "name": "Sci-Fi Sitcom Toon",
  "category": "Cartoons",
  "line": "A jaded genius opens a portal just to buy coffee and tumbles through ever-stranger universes.",
  "uses": [
   "Comedy",
   "Tech brands",
   "Social shorts"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "midcentury-toon",
  "num": "55",
  "name": "Mid-century Cartoon",
  "category": "Cartoons",
  "line": "A robot vacuum set up in three steps, told like a 1950s classroom film.",
  "uses": [
   "Set-up guides",
   "Help centres",
   "How-to"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "comic-history",
  "num": "56",
  "name": "Comic History Cartoon",
  "category": "Cartoons",
  "line": "Alsace-Lorraine changed hands four times between 1871 and 1945: each time someone tore off the paper and pasted a new piece, and the woman living on it never moved.",
  "uses": [
   "Territorial changes in history",
   "Light explainers on geopolitics",
   "Market share and turf-war stories"
  ],
  "needs": [
   "image-generation"
  ],
  "palette": {
   "accent": "#F5E9C4",
   "paper": "#F1E8D2",
   "ink": "#2B2219",
   "swatch": [
    "#F1E8D2",
    "#2B2219",
    "#6E93D6",
    "#5D6672"
   ]
  }
 },
 {
  "slug": "manga-panels",
  "num": "57",
  "name": "Manga Panels",
  "category": "Cartoons",
  "line": "A street photographer chases a running light to the moment the pigeons rise; her pocket camera splits that second into thirty panels.",
  "uses": [
   "Music videos",
   "Product launches",
   "Anime openings"
  ],
  "needs": [
   "image-generation"
  ],
  "palette": {
   "accent": "#F03C1E",
   "paper": "#F3F0E8",
   "ink": "#121212",
   "swatch": [
    "#F3F0E8",
    "#121212",
    "#F03C1E"
   ]
  }
 },
 {
  "slug": "pixel-rpg",
  "num": "58",
  "name": "16-bit Pixel RPG",
  "category": "Games",
  "line": "At the final boss door a hero saves the game, and the save screen replays the whole journey.",
  "uses": [
   "Game trailers",
   "Recaps",
   "Nostalgia"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "hd-2d",
  "num": "59",
  "name": "2.5D Pixel Art",
  "category": "Games",
  "line": "The lighthouse goes dark; a girl carries the last flame through a night forest and up the storm cliffs.",
  "uses": [
   "Game trailers",
   "Fantasy",
   "Story films"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "microgame",
  "num": "60",
  "name": "Microgame Frenzy",
  "category": "Games",
  "line": "A clumsy cadet survives a five-second boot camp, faster and faster, until the boss: landing home.",
  "uses": [
   "Game trailers",
   "Onboarding",
   "Social shorts"
  ],
  "needs": [],
  "palette": {
   "accent": "#FF2E88",
   "paper": "#FF2E88",
   "ink": "#2A0F5C",
   "swatch": [
    "#2A0F5C",
    "#FF2E88",
    "#FFC928",
    "#1FD1D1"
   ]
  }
 },
 {
  "slug": "game-show",
  "num": "61",
  "name": "Rhythm Game Show",
  "category": "Games",
  "line": "The history of AI as a rhythm game: models take the stage on the beat, and a report card closes the show.",
  "uses": [
   "Tech timelines",
   "Year in review",
   "Variety shows"
  ],
  "needs": [],
  "palette": {
   "accent": "#FFB870",
   "paper": "#FFB870",
   "ink": "#FFA85A",
   "swatch": [
    "#FFB870",
    "#FFA85A"
   ]
  }
 },
 {
  "slug": "ascii-crt",
  "num": "62",
  "name": "CRT ASCII Terminal",
  "category": "Film & Tape",
  "line": "A moon-base AI wakes after forty years to a signal from Earth, and replies by drawing “home” in characters.",
  "uses": [
   "Developer tools",
   "Sci-fi",
   "Tech brands"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "silent-film",
  "num": "63",
  "name": "1920s Silent Film",
  "category": "Film & Tape",
  "line": "A baker's boy chases a runaway loaf downhill, then breaks it in half for a hungry girl.",
  "uses": [
   "Comedy",
   "Retro brands",
   "Silent storytelling"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "backrooms",
  "num": "64",
  "name": "Liminal Found Footage",
  "category": "Film & Tape",
  "line": "A new night-shift hire films their first night in an endless yellow office, following the rules on the wall.",
  "uses": [
   "Horror",
   "Mystery & ARG",
   "Game teasers"
  ],
  "needs": [],
  "palette": {
   "accent": "#D5BD66",
   "paper": "#E6ECE6",
   "ink": "#4D3D26",
   "swatch": [
    "#D5BD66",
    "#4D3D26",
    "#8C763C",
    "#9FC7C0"
   ]
  }
 },
 {
  "slug": "scratch-film",
  "num": "65",
  "name": "Scratch Film",
  "category": "Film & Tape",
  "line": "A finger-long lanternfish climbs half a kilometre in the dark, hides its shadow with its own lights, and turns out to be one of countless animals rising every night.",
  "uses": [
   "Things that happen in the dark",
   "One mark to a whole system",
   "Small adventures told in light and shadow"
  ],
  "needs": [],
  "palette": {
   "accent": "#2F86FF",
   "paper": "#FFF4DC",
   "ink": "#050403",
   "swatch": [
    "#1FB39A",
    "#2F86FF",
    "#FF3220",
    "#FFC81C"
   ]
  }
 },
 {
  "slug": "double-exposure",
  "num": "66",
  "name": "Double Exposure",
  "category": "Film & Tape",
  "line": "From the mountains to the sea as night falls: a stag, a wolf, an eagle, a salmon and a whale, each carrying its own place inside its silhouette, until the whale's harbour lands on the real shore.",
  "uses": [
   "Brand and city films",
   "Documentary and series openings",
   "Music video intros"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "dark-keynote",
  "num": "67",
  "name": "Dark Tech Keynote",
  "category": "Screens & Interfaces",
  "line": "Launch film for Tidy, a fictional app: one buried cursor snaps hundreds of windows back into place.",
  "uses": [
   "Product launches",
   "SaaS",
   "Keynotes"
  ],
  "needs": [],
  "palette": {
   "accent": "#FF7A1A",
   "paper": "#8B7CFF",
   "ink": "#FF7A1A",
   "swatch": [
    "#B7F34A",
    "#8B7CFF",
    "#FF7A1A"
   ]
  }
 },
 {
  "slug": "living-screencast",
  "num": "68",
  "name": "Mascot Screencast",
  "category": "Screens & Interfaces",
  "line": "Clawd hops out of the terminal into the Claude app and acts out plan mode and self-checks in one take.",
  "uses": [
   "Product tutorials",
   "Feature launches",
   "Onboarding"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "hologram-hud",
  "num": "69",
  "name": "Sci-fi Hologram HUD",
  "category": "Screens & Interfaces",
  "line": "An e-bike is scanned into a hologram; target boxes lock onto the battery, motor and brakes.",
  "uses": [
   "Spec walkthroughs",
   "Launch videos",
   "Trade shows"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "desktop-flythrough",
  "num": "70",
  "name": "Tabletop App Flythrough",
  "category": "Screens & Interfaces",
  "line": "A cat photo hops across app cards on a sunlit desk, from one phone to a friend's.",
  "uses": [
   "App explainers",
   "Workflows",
   "Products"
  ],
  "needs": [],
  "palette": {
   "accent": "#F39A5B",
   "paper": "#FCFBFF",
   "ink": "#1D1A2E",
   "swatch": [
    "#E7E4F3",
    "#CBC5E2",
    "#FCFBFF",
    "#1D1A2E"
   ]
  }
 },
 {
  "slug": "spreadsheet",
  "num": "71",
  "name": "Spreadsheet Film",
  "category": "Screens & Interfaces",
  "line": "The total says treatment B; unhide the stone-size columns and A wins every group. Simpson's paradox told in one sheet, 1 cell = 1 patient.",
  "uses": [
   "Data literacy",
   "Finance & costs",
   "Analytics explainers"
  ],
  "needs": [],
  "palette": {
   "accent": "#FFB21F",
   "paper": "#F1F0EB",
   "ink": "#17120A",
   "swatch": [
    "#B8F25A",
    "#E8382D",
    "#2A2F6C",
    "#FFB21F"
   ]
  }
 },
 {
  "slug": "one-bit-dither",
  "num": "72",
  "name": "1-bit Dither",
  "category": "Screens & Interfaces",
  "line": "February 1966: the first close-up of the Moon arrives at an English radio telescope as a newspaper fax, printed one line at a time in two inks, a day early and stretched too tall.",
  "uses": [
   "History told through a chain of media",
   "Printing, scanning and signals",
   "Night scenes and space"
  ],
  "needs": [],
  "palette": {
   "accent": "#E9E6D6",
   "paper": "#E9E6D6",
   "ink": "#16161A",
   "swatch": [
    "#16161A",
    "#E9E6D6"
   ]
  }
 },
 {
  "slug": "circuit-board",
  "num": "73",
  "name": "Circuit Board",
  "category": "Light & Lines",
  "line": "Rivers become copper traces as current runs 2,080 km from a dam to a phone charger.",
  "uses": [
   "Energy",
   "Supply chains",
   "Devices"
  ],
  "needs": [],
  "palette": {
   "accent": "#D9B25B",
   "paper": "#F2EEE1",
   "ink": "#05190F",
   "swatch": [
    "#05190F",
    "#1C6A44",
    "#4AA977",
    "#D9B25B"
   ]
  }
 },
 {
  "slug": "firefly-pointillism",
  "num": "74",
  "name": "Firefly Pointillism",
  "category": "Light & Lines",
  "line": "A firefly's blink is a question: a girl gets her answer as a deer, loses every light in a storm, and asks the whole dark with the last one.",
  "uses": [
   "Picture-book stories",
   "Many becoming one",
   "Night and nature lyric"
  ],
  "needs": [],
  "palette": {
   "accent": "#F5ECC6",
   "paper": "#EEF5D6",
   "ink": "#050708",
   "swatch": [
    "#050708",
    "#060907",
    "#B2A076",
    "#F5ECC6"
   ]
  }
 },
 {
  "slug": "flow-field",
  "num": "75",
  "name": "Flow-field Wind Lines",
  "category": "Light & Lines",
  "line": "Thousands of ink wind lines, computed from the best track, draw Super Typhoon Yagi: the eye opening over the South China Sea, the landfall on Hainan, the spiral coming apart in Vietnam, and a whole week folded into one l",
  "uses": [
   "Storms, monsoons and other weather",
   "Ocean currents and river floods",
   "Any flow measured against a threshold"
  ],
  "needs": [],
  "palette": {
   "accent": "#C83A24",
   "paper": "#ECE0C4",
   "ink": "#262C38",
   "swatch": [
    "#262C38",
    "#2C3A4A",
    "#3E525C",
    "#705C3A"
   ]
  }
 },
 {
  "slug": "oscilloscope-math",
  "num": "76",
  "name": "Oscilloscope Math",
  "category": "Light & Lines",
  "line": "How do you roll a square out of circles? Spinning circles stack into a square wave, until a dive into one corner finds the 9% spike that never goes away.",
  "uses": [
   "Maths and physics lessons",
   "Signals and electronics",
   "Science explainers"
  ],
  "needs": [],
  "palette": {
   "accent": "#4DFF88",
   "paper": "#E6FFEC",
   "ink": "#010402",
   "swatch": [
    "#010402",
    "#0B2412",
    "#4DFF88",
    "#8DFFB0"
   ]
  }
 },
 {
  "slug": "neon-tubes",
  "num": "77",
  "name": "Neon Tubes",
  "category": "Light & Lines",
  "line": "A neon cat goes out for the goldfish on the sign at the end of the street, cracks its bowl, and runs the fading fish home through the rain to the goblet on its own sign.",
  "uses": [
   "Shop openings and mascot stories",
   "Nightlife and city-pop music videos",
   "City and festival night idents"
  ],
  "needs": [],
  "palette": {
   "accent": "#FF3D9E",
   "paper": "#FF3D9E",
   "ink": "#1A0A24",
   "swatch": [
    "#1FF2D9",
    "#FF3D9E",
    "#FF2A08",
    "#3D75FF"
   ]
  }
 },
 {
  "slug": "brick-toy",
  "num": "78",
  "name": "Brick Toy",
  "category": "3D & Miniature",
  "line": "A brick astronaut builds a rocket from spare parts and flies to a brick moon.",
  "uses": [
   "Toys & kids",
   "Product builds",
   "Space"
  ],
  "needs": [],
  "palette": {
   "accent": "#0055BF",
   "paper": "#F2F2EE",
   "ink": "#1B2A34",
   "swatch": [
    "#C91A09",
    "#0055BF",
    "#F2CD37",
    "#237841"
   ]
  }
 },
 {
  "slug": "paper-popup",
  "num": "79",
  "name": "Paper Pop-up Book",
  "category": "3D & Miniature",
  "line": "A pop-up book opens on a desk; a sprite named Pip adventures through paper worlds and jumps out into ours.",
  "uses": [
   "Children's books",
   "Game trailers",
   "Story films"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "tilt-shift",
  "num": "80",
  "name": "Tilt-Shift Miniature",
  "category": "3D & Miniature",
  "line": "Morning rush hour in a town that looks like a model: traffic, trains and tiny people.",
  "uses": [
   "City promos",
   "Real estate",
   "Transport"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "lowpoly-island",
  "num": "81",
  "name": "Low-poly Isometric Island",
  "category": "3D & Miniature",
  "line": "An island and its village grow tile by tile from an empty sea, each tile a note, into a starry night.",
  "uses": [
   "Game trailers",
   "World building",
   "Calm content"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "glass-product",
  "num": "82",
  "name": "Glass Product Render",
  "category": "3D & Miniature",
  "line": "Unboxing and close-ups of Aura, fictional glass earbuds, in strip-light sweeps and caustics.",
  "uses": [
   "Product launches",
   "Consumer tech",
   "Beauty"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "memphis-diorama",
  "num": "83",
  "name": "Memphis Diorama",
  "category": "3D & Miniature",
  "line": "One river bend, four seasons, one take; each turns when the big tree squats and springs back.",
  "uses": [
   "Web heroes",
   "Ambient loops",
   "Seasons"
  ],
  "needs": [],
  "palette": {
   "accent": "#FFD234",
   "paper": "#B9A0FF",
   "ink": "#2F5BFF",
   "swatch": [
    "#FFD234",
    "#FF7EB3",
    "#5CC8FF",
    "#5EDFB0"
   ]
  }
 },
 {
  "slug": "isometric-picture-book",
  "num": "84",
  "name": "Isometric People Scene",
  "category": "3D & Miniature",
  "line": "Travellers board an isometric plane, and the order shows why one way is nearly twice as fast.",
  "uses": [
   "Everyday rules",
   "Queues",
   "Comparisons"
  ],
  "needs": [],
  "palette": {
   "accent": "#E2AE3A",
   "paper": "#F1E8D8",
   "ink": "#2A2E29",
   "swatch": [
    "#F1E8D8",
    "#EAE2D3",
    "#F2E5CE",
    "#2A2E29"
   ]
  }
 },
 {
  "slug": "crayon-world",
  "num": "85",
  "name": "Crayon World 3D",
  "category": "3D & Miniature",
  "line": "A first-person flight over a crayon village to one flower in an old man's garden; then his eyes, and what he says.",
  "uses": [
   "Short stories",
   "Tributes",
   "Journeys"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "satellite-briefing",
  "num": "86",
  "name": "Satellite Briefing",
  "category": "Instruments & Evidence",
  "line": "A satellite follows the map to the Aral Sea and finds a desert; only the part someone dammed came back.",
  "uses": [
   "Climate",
   "News explainers",
   "Geography"
  ],
  "needs": [],
  "palette": {
   "accent": "#FFBE55",
   "paper": "#F2F5F6",
   "ink": "#070B0E",
   "swatch": [
    "#070B0E",
    "#A1A7A9",
    "#F2F5F6",
    "#FFBE55"
   ]
  }
 },
 {
  "slug": "briefing-board",
  "num": "87",
  "name": "Engineering Briefing Board",
  "category": "Instruments & Evidence",
  "line": "Four bridge types are tested on one briefing wall, and the ship that must pass under picks the winner.",
  "uses": [
   "Engineering",
   "Option comparisons",
   "Briefings"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "lidar-survey",
  "num": "88",
  "name": "LiDAR Survey",
  "category": "Instruments & Evidence",
  "line": "A laser survey strips the canopy off a Connecticut forest and finds 3.4 km of old farm walls.",
  "uses": [
   "Heritage",
   "Environment",
   "Site surveys"
  ],
  "needs": [],
  "palette": {
   "accent": "#D4FFF0",
   "paper": "#D4FFF0",
   "ink": "#05080A",
   "swatch": [
    "#05080A",
    "#1F3F35",
    "#5C9A7A",
    "#E2F3DC"
   ]
  }
 },
 {
  "slug": "microscope",
  "num": "89",
  "name": "Under the Microscope",
  "category": "Instruments & Evidence",
  "line": "One continuous move from a liver slide to a single nucleus; two circles, counted pixel by pixel, differ 2.4 times in blue.",
  "uses": [
   "Biomedicine",
   "Materials science",
   "Skincare science"
  ],
  "needs": [],
  "palette": {
   "accent": "#181B1F",
   "paper": "#F4F1EC",
   "ink": "#0B0D0F",
   "swatch": [
    "#F4F1EC",
    "#0B0D0F",
    "#2A3036",
    "#181B1F"
   ]
  }
 },
 {
  "slug": "archive-lighttable",
  "num": "90",
  "name": "Archive Light Table",
  "category": "Instruments & Evidence",
  "line": "The telegram said 57 seconds; under a loupe, the Wrights' glass negatives and the archive say 59.",
  "uses": [
   "Brand history",
   "Archive stories",
   "Museums"
  ],
  "needs": [],
  "palette": {
   "accent": "#FF5A1F",
   "paper": "#F7F9FB",
   "ink": "#15171A",
   "swatch": [
    "#F7F9FB",
    "#15171A",
    "#FF5A1F"
   ]
  }
 },
 {
  "slug": "security-xray",
  "num": "91",
  "name": "Security X-ray",
  "category": "Instruments & Evidence",
  "line": "One night at an airport screening console: a power bank, a bottle of water, and six live crabs that move in the CT.",
  "uses": [
   "Airport and customs screening",
   "Parcel and cargo inspection",
   "Product internals"
  ],
  "needs": [],
  "palette": {
   "accent": "#080F1A",
   "paper": "#080F1A",
   "ink": "#080F1A",
   "swatch": [
    "#080F1A"
   ]
  }
 },
 {
  "slug": "dark-documentary",
  "num": "92",
  "name": "Radar Sweep Documentary",
  "category": "Instruments & Evidence",
  "line": "A storm at Parkes, 21 July 1969: a 64-metre dish tipped to its limit holds on and catches the moonwalk for the world.",
  "uses": [
   "History of science and engineering",
   "Archaeology, sites and reconstructions",
   "Astronomy, deep space and survey"
  ],
  "needs": [],
  "palette": {
   "accent": "#FF8C78",
   "paper": "#EEF2F6",
   "ink": "#3B3F44",
   "swatch": [
    "#B3DBFF",
    "#F2C48D",
    "#FF8C78",
    "#EEF2F6"
   ]
  }
 },
 {
  "slug": "thermal-camera",
  "num": "93",
  "name": "Thermal Camera",
  "category": "Instruments & Evidence",
  "line": "A thermal camera circles an old apartment block on a snowy night: a leaking window, pipes inside the walls, a cat asleep on a warm bonnet, and the same block a year after its retrofit.",
  "uses": [
   "Building and energy inspection",
   "Wildlife at night",
   "Machines and electrics"
  ],
  "needs": [],
  "palette": {
   "accent": "#FFBF21",
   "paper": "#FFFADB",
   "ink": "#000008",
   "swatch": [
    "#000008",
    "#120554",
    "#4D0894",
    "#991294"
   ]
  }
 },
 {
  "slug": "dataviz",
  "num": "94",
  "name": "Data Storytelling",
  "category": "Data & Maps",
  "line": "A hundred years of summer temperatures, where the chart itself tells the story.",
  "uses": [
   "Data journalism",
   "Reports",
   "Climate & science"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "white-model",
  "num": "95",
  "name": "Projection-Mapped Model",
  "category": "Data & Maps",
  "line": "A projector paints Rotterdam's white model layer by layer, from the 1940 gap to today's towers.",
  "uses": [
   "Urban planning",
   "Exhibitions",
   "City data"
  ],
  "needs": [],
  "palette": null
 },
 {
  "slug": "data-physical",
  "num": "96",
  "name": "Data Physicalization",
  "category": "Data & Maps",
  "line": "Twelve years of wind and solar stacked as real plates, spiralling round a walnut dial until solar overtakes.",
  "uses": [
   "Annual reports",
   "Investor decks",
   "Energy data"
  ],
  "needs": [],
  "palette": {
   "accent": "#D4521C",
   "paper": "#C8CCD1",
   "ink": "#1C1D20",
   "swatch": [
    "#C4BEB4",
    "#C8CCD1",
    "#9FD3D6",
    "#D2B07A"
   ]
  }
 },
 {
  "slug": "transit-map",
  "num": "97",
  "name": "Transit Map",
  "category": "Data & Maps",
  "line": "A printed metro map grows from one 6 km line in 1993 to 21 lines and 906 km.",
  "uses": [
   "Transport",
   "Growth over time",
   "Networks"
  ],
  "needs": [],
  "palette": {
   "accent": "#E3002B",
   "paper": "#F2EEE5",
   "ink": "#1B1C1E",
   "swatch": [
    "#F2EEE5",
    "#1B1C1E",
    "#4A4740",
    "#BCD6EA"
   ]
  }
 },
 {
  "slug": "map-explainer",
  "num": "98",
  "name": "3D Map Explainer",
  "category": "Data & Maps",
  "line": "From the globe down into the strait a fifth of the world's oil squeezes through: two lanes, a cut through the sea floor, and pipelines that can carry only a fraction of it around.",
  "uses": [
   "News and geopolitics",
   "Energy, trade and shipping",
   "Rivers, borders and terrain"
  ],
  "needs": [],
  "palette": {
   "accent": "#FFA63D",
   "paper": "#F6EEE0",
   "ink": "#0E2230",
   "swatch": [
    "#0E2230",
    "#1F5A5C",
    "#E8D2A6",
    "#FFA63D"
   ]
  }
 },
 {
  "slug": "pip-simulation",
  "num": "99",
  "name": "Blob Simulation",
  "category": "Data & Maps",
  "line": "160 flocked Pips race for beans: the fast ones eat first and run dry first, and after 20 generations the board turns blue.",
  "uses": [
   "Evolution and natural selection",
   "Game theory and agent-based models",
   "Epidemics, queues and markets"
  ],
  "needs": [],
  "palette": {
   "accent": "#FF9A8F",
   "paper": "#FFF7EA",
   "ink": "#4A6FE3",
   "swatch": [
    "#FF9A8F",
    "#FFF7EA",
    "#F4EEE3",
    "#4A6FE3"
   ]
  }
 }
];

export const OPUSCAR_CATEGORIES: string[] = Array.from(new Set(OPUSCAR_STYLES.map((s) => s.category)));

export function opuscarBySlug(slug: string | null | undefined): OpuscarStyle | null {
  const s = String(slug || "").trim();
  if (!s) return null;
  return OPUSCAR_STYLES.find((x) => x.slug === s) || null;
}
