/**
 * The powers of the world when a campaign begins in 1450. Names and seats are
 * drawn from the states of the time, but this is alternate history: borders
 * follow the game's districts, and Byzantium still holds the Aegean. Cities
 * keep their modern names as landmarks. The first city is the capital.
 */
export interface Power {
  name: string;
  color: string;
  cities: readonly string[];
}

const power = (name: string, color: string, cities: string): Power => ({
  name,
  color,
  cities: cities.split(', '),
});

export const POWERS: readonly Power[] = [
  // Anatolia, the Balkans and the Black Sea
  power('Byzantine Empire', '#7a4cc4', 'Istanbul, Thessaloniki, Bursa, İzmir'),
  power('Ottoman Sultanate', '#2f8f5b', 'Ankara'),
  power('Karaman Sultanate', '#b5653a', 'Konya, Adana'),
  power('Empire of Trebizond', '#b8953a', 'Samsun, Batumi'),
  power('Duchy of Athens', '#4f86b8', 'Athens'),
  power('Kingdom of Cyprus', '#c98a4b', 'Nicosia'),
  power('Tsardom of Bulgaria', '#5f8f3e', 'Sofia, Constanța'),
  power('Serbian Despotate', '#a5404c', 'Belgrade, Skopje, Pristina'),
  power('League of Lezhë', '#8c3b3b', 'Tirana'),
  power('Principality of Zeta', '#6a7fa8', 'Podgorica'),
  power('Kingdom of Bosnia', '#3f7f8f', 'Sarajevo, Banja Luka'),
  power('Principality of Wallachia', '#c2a23c', 'Bucharest'),
  power('Principality of Moldavia', '#9a5f8c', 'Iași, Chișinău'),
  power('Crimean Khanate', '#4c9a8a', 'Sevastopol, Odessa, Dnipro'),
  power('Kingdom of Georgia', '#a84a5e', 'Tbilisi, Sukhumi'),
  power('Principality of Circassia', '#6f8a4a', 'Krasnodar, Sochi, Nalchik'),

  // Central and eastern Europe
  power(
    'Kingdom of Hungary',
    '#7c8f3a',
    'Budapest, Bratislava, Novi Sad, Zagreb',
  ),
  power('Kingdom of Poland', '#b8485a', 'Kraków, Warsaw, Lviv'),
  power(
    'Grand Duchy of Lithuania',
    '#8a6a9f',
    'Vilnius, Minsk, Kyiv, Brest, Smolensk, Zhytomyr',
  ),
  power('Teutonic Order', '#7d8790', 'Kaliningrad, Gdańsk'),
  power('Livonian Order', '#5a7f9f', 'Riga, Tallinn'),
  power(
    'Grand Duchy of Moscow',
    '#4f8a4a',
    'Moscow, Tver, Yaroslavl, Vologda, Nizhny Novgorod',
  ),
  power(
    'Novgorod Republic',
    '#5b9fb5',
    'St.  Petersburg, Petrozavodsk, Archangel',
  ),
  power('Pskov Republic', '#9f8f5a', 'Pskov'),
  power('Principality of Ryazan', '#b57a4a', 'Ryazan, Voronezh, Bryansk'),
  power(
    'Great Horde',
    '#b89a4a',
    'Volgograd, Astrakhan, Rostov, Saratov, Donetsk, Kharkiv, Stavropol',
  ),
  power('Khanate of Kazan', '#4a8f7a', 'Kazan, Ulyanovsk, Samara, Penza, Ufa'),
  power('Kingdom of Bohemia', '#a86a3a', 'Prague, Dresden'),
  power('Archduchy of Austria', '#c06a6a', 'Vienna, Ljubljana, Trento'),
  power('Duchy of Bavaria', '#4f79a8', 'Munich'),
  power('March of Brandenburg', '#8f7a4a', 'Berlin'),
  power('Hanseatic League', '#b0506a', 'Hamburg'),
  power('Electoral Palatinate', '#7f9f4a', 'Frankfurt, Strasbourg, Luxembourg'),
  power('Swiss Confederacy', '#b54a4a', 'Zürich, Bern, Vaduz'),

  // The north
  power(
    'Kingdom of Denmark',
    '#a83f4a',
    'København, Malmö, Oslo, Bergen, Kristiansand, Trondheim, Reykjavík',
  ),
  power(
    'Kingdom of Sweden',
    '#4a7fb0',
    'Stockholm, Helsinki, Tampere, Sundsvall, Vaasa, Mariehamn',
  ),
  power('Kingdom of Scotland', '#4f6fa8', 'Edinburgh, Glasgow'),
  power('Lordship of Ireland', '#4a9a5f', 'Dublin, Belfast, Douglas'),
  power(
    'Kingdom of England',
    '#b04f4f',
    'London, Birmingham, Manchester, Cardiff, Rouen, Caen, Bordeaux',
  ),

  // France, Iberia and Italy
  power(
    'Kingdom of France',
    '#4a69b5',
    'Paris, Orléans, Reims, Lyon, Limoges, Poitier, Toulouse, Montpellier, Clermont-Ferrand',
  ),
  power(
    'Duchy of Burgundy',
    '#9f4a7a',
    'Dijon, Brussels, Lille, Besançon, The Hague, Amsterdam, Nancy',
  ),
  power('Duchy of Brittany', '#6f7a85', 'Rennes, Nantes'),
  power('Duchy of Savoy', '#a87a5a', 'Turin, Geneva, Aosta'),
  power('Duchy of Milan', '#5a9f6a', 'Milan'),
  power('Republic of Genoa', '#c0605a', 'Genoa, Ajaccio, Monaco'),
  power('Republic of Venice', '#b07f3f', 'Venice, Trieste'),
  power('Republic of Florence', '#b8604a', 'Florence'),
  power(
    'Papal States',
    '#c9b36a',
    'Rome, Perugia, Ancona, Bologna, San Marino',
  ),
  power(
    'Kingdom of Naples',
    '#5f8fb0',
    "Naples, Bari, Potenza, L'Aquila, Campobasso, Catanzaro",
  ),
  power('Knights Hospitaller', '#9f4040', 'Valletta'),
  power(
    'Crown of Aragon',
    '#c79a3a',
    'Barcelona, Valencia, Palermo, Catania, Cagliari, Andorra',
  ),
  power('Crown of Castile', '#a85a7f', 'Madrid, Seville, Bilbao, Vigo'),
  power('Emirate of Granada', '#4f9f6f', 'Gibraltar'),
  power('Kingdom of Portugal', '#3f8f7f', 'Lisbon, Funchal, Ponta Delgada'),

  // North Africa and the Near East
  power(
    'Marinid Sultanate',
    '#a8703f',
    'Fez, Rabat, Casablanca, Marrakesh, Safi',
  ),
  power('Kingdom of Tlemcen', '#7f8f4f', 'Oran, Oujda, Algiers'),
  power(
    'Hafsid Sultanate',
    '#b5834a',
    'Tunis, Sousse, Annaba, Constantine, Tripoli',
  ),
  power(
    'Mamluk Sultanate',
    '#b89f3f',
    'Cairo, Alexandria, Bur Said, Suez, El Faiyum, Asyut, Jerusalem, Gaza City, Damascus, Beirut, Aleppo',
  ),
  power('Sharifate of Mecca', '#5f8f6f', 'Makkah, Medina, Jeddah'),
  power('Tahirid Yemen', '#8f5f4f', 'Sanaa, Taizz, Aden'),
  power('Sultanate of Oman', '#4f8f9f', 'Muscat'),
  power('Kingdom of Hormuz', '#9f6f4f', 'Bandar-e-Abbas, Dubai, Abu Dhabi'),
  power('Jabrid Emirate', '#a88f5f', 'Riyadh, Manama, Doha'),
  power('Aq Qoyunlu', '#8f8fa0', 'Mosul, Yerevan'),
  power(
    'Qara Qoyunlu',
    '#5f6f8f',
    'Tabriz, Baghdad, Hamadan, Kirkuk, Basra, Najaf',
  ),
  power('Shirvanshahs', '#6f9f8f', 'Baku'),
  power(
    'Timurid Empire',
    '#4f9f9f',
    'Herat, Samarkand, Bukhara, Mashhad, Tehran, Isfahan, Yazd, Shiraz, Mary',
  ),
  power('Uzbek Khanate', '#8f7f3f', 'Tashkent, Qyzylorda, Shymkent, Nukus'),
  power('Moghulistan', '#a86f5f', 'Kashgar, Yining, Bishkek, Almaty, Shache'),

  // India
  power(
    'Delhi Sultanate',
    '#4f8f4f',
    'Delhi, Lahore, Agra, Meerut, Chandigarh, Multan',
  ),
  power(
    'Sultanate of Jaunpur',
    '#9f5f6f',
    'Varanasi, Lucknow, Allahabad, Patna',
  ),
  power(
    'Bengal Sultanate',
    '#5f9f5f',
    'Dhaka, Kolkata, Khulna, Rajshahi, Chattogram',
  ),
  power(
    'Sultanate of Gujarat',
    '#b0803f',
    'Ahmedabad, Vadodara, Rajkot, Surat',
  ),
  power('Sultanate of Malwa', '#8f6f9f', 'Indore, Bhopal'),
  power('Kingdom of Mewar', '#b5574f', 'Jaipur, Jodhpur, Kota'),
  power(
    'Bahmani Sultanate',
    '#3f8f6f',
    'Kalaburagi, Sholapur, Pune, Mumbai, Aurangabad, Nanded',
  ),
  power(
    'Vijayanagara Empire',
    '#c0803a',
    'Hubballi, Bengaluru, Chennai, Mysuru, Madurai, Kochi, Mangaluru',
  ),
  power(
    'Gajapati Kingdom',
    '#6f5f9f',
    'Bhubaneswar, Cuttack, Vishakhapatnam, Vijayawada',
  ),
  power('Kashmir Sultanate', '#5f8fa8', 'Srinagar, Jammu, Leh'),
  power('Kingdom of Sind', '#a89f5f', 'Karachi, Larkana'),
  power(
    'Kingdom of Kotte',
    '#5fa87f',
    'Colombo, Kandy, Sri Jayawardenepura Kotte',
  ),

  // East and South-East Asia
  power(
    'Ming Empire',
    '#c2a03f',
    'Beijing, Tianjin, Jinan, Taiyuan, Zhengzhou, Xian, Nanjing, Hangzhou, Wuhan, Nanchang, Changsha, Fuzhou',
  ),
  power('Kingdom of Joseon', '#5f7fb0', 'Seoul, Busan, Pyongyang, Daejeon'),
  power('Ashikaga Shogunate', '#a84f4f', 'Kyoto, Ōsaka, Nagoya, Tokyo'),
  power('Ryukyu Kingdom', '#4fa89f', 'Naha'),
  power(
    'Oirat Confederation',
    '#8f8f4f',
    'Ulaanbaatar, Hohhot, Baotou, Erdenet',
  ),
  power('Phagmodrupa Tibet', '#9f7f5f', 'Lhasa, Xigaze'),
  power('Dai Viet', '#6f9f3f', 'Hanoi, Haiphong, Da Nang'),
  power(
    'Kingdom of Ayutthaya',
    '#b06f8f',
    'Bangkok, Nakhon Ratchasima, Surat Thani',
  ),
  power('Khmer Kingdom', '#7f5f8f', 'Phnom Penh, Siem Reap'),
  power('Kingdom of Ava', '#5f9f8f', 'Mandalay, Naypyidaw'),
  power('Hanthawaddy Kingdom', '#a8a04f', 'Yangon'),
  power(
    'Sultanate of Malacca',
    '#4f7f9f',
    'Kuala Lumpur, George Town, Singapore',
  ),
  power('Majapahit Empire', '#a85f3f', 'Surabaya, Malang, Surakarta, Semarang'),
  power('Sunda Kingdom', '#6f8f5f', 'Bandung, Jakarta'),

  // Africa south of the Sahara
  power(
    'Ethiopian Empire',
    '#4f8f3f',
    'Gondar, Addis Ababa, Bahir Dar, Mekele',
  ),
  power('Adal Sultanate', '#b08f4f', 'Berbera, Hargeisa, Djibouti, Dire Dawa'),
  power('Kingdom of Makuria', '#8f5f5f', 'Dongola, Khartoum'),
  power('Mali Empire', '#c08f3f', 'Bamako, Ségou, Djenné, Kankan'),
  power('Songhai Empire', '#9f6f3f', 'Gao, Timbuktu, Niamey'),
  power('Bornu Empire', '#5f8f8f', "Maiduguri, N'Djamena, Zinder"),
  power('Kingdom of Benin', '#8f3f4f', 'Benin City, Lagos, Warri'),
  power('Kingdom of Kongo', '#5f6fa8', 'Matadi, Kinshasa, Luanda'),
  power(
    'Kilwa Sultanate',
    '#4f9fa8',
    'Zanzibar, Dar es Salaam, Mombasa, Pemba',
  ),
  power('Mutapa Empire', '#a86f4f', 'Harare, Tete, Bulawayo'),

  // The Americas
  power(
    'Aztec Triple Alliance',
    '#3f9f7f',
    'Mexico City, Puebla, Veracruz, Acapulco',
  ),
  power('League of Mayapan', '#7f9f3f', 'Mérida, Campeche, Cancún'),
  power(
    'Inca Empire',
    '#c0703a',
    'Cusco, Lima, Arequipa, Huancayo, La Paz, Ica',
  ),
  power('Kingdom of Chimor', '#8f7f9f', 'Trujillo, Chimbote, Piura'),
  power('Muisca Confederation', '#a8903f', 'Bogota, San Cristóbal'),
];

/** Colours for the realms that have no entry above. */
export const REALM_COLORS = [
  '#8f6a4f',
  '#4f8a86',
  '#99703f',
  '#6a7f9f',
  '#7f8f5a',
  '#9f5a5f',
  '#5a8f6a',
  '#8a5f8f',
  '#a08a4a',
  '#4f7690',
  '#b0705a',
  '#668f4a',
  '#8f4f6a',
  '#4a8f9a',
  '#a3784f',
  '#6f6fa0',
  '#5f8f4f',
  '#a35f46',
] as const;

export const REALM_TITLES = [
  'Kingdom of',
  'Principality of',
  'Realm of',
  'Confederation of',
  'League of',
  'Lordship of',
] as const;

/** Great cities of the age count for more than their district's size. */
export const GREAT_CITIES: Readonly<Record<string, number>> = {
  Istanbul: 1.7,
  Bursa: 1.15,
  Thessaloniki: 1.2,
  Cairo: 1.9,
  Alexandria: 1.3,
  Damascus: 1.4,
  Aleppo: 1.3,
  Baghdad: 1.3,
  Tabriz: 1.35,
  Samarkand: 1.35,
  Herat: 1.3,
  Venice: 1.8,
  Genoa: 1.5,
  Florence: 1.45,
  Milan: 1.55,
  Naples: 1.45,
  Rome: 1.2,
  Paris: 1.8,
  London: 1.4,
  Brussels: 1.4,
  Seville: 1.3,
  Lisbon: 1.35,
  Barcelona: 1.25,
  Prague: 1.3,
  Vienna: 1.25,
  Hamburg: 1.3,
  Kraków: 1.2,
  Moscow: 1.2,
  Fez: 1.35,
  Tunis: 1.35,
  Ankara: 1.05,
  Beijing: 2,
  Nanjing: 1.9,
  Hangzhou: 1.7,
  Delhi: 1.45,
  Ahmedabad: 1.4,
  Hubballi: 1.6,
  Kyoto: 1.5,
  Seoul: 1.35,
  Bangkok: 1.3,
  'Mexico City': 1.7,
  Cusco: 1.4,
};
