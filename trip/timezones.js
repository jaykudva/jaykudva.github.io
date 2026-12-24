// The timezone to suggest when a place wins on the Where tab: the capital's (or the
// main city's) for countries with several, since a trip there needs one to start
// from. It is a suggestion; the destination sheet still lets you change it.
// Keys are the place names the globe uses (world-atlas countries, US states).

const PLACE_TIMEZONES = {
  // Americas
  'United States of America': 'America/New_York', 'Canada': 'America/Toronto', 'Mexico': 'America/Mexico_City',
  'Greenland': 'America/Nuuk', 'Guatemala': 'America/Guatemala', 'Belize': 'America/Belize', 'Honduras': 'America/Tegucigalpa',
  'El Salvador': 'America/El_Salvador', 'Nicaragua': 'America/Managua', 'Costa Rica': 'America/Costa_Rica', 'Panama': 'America/Panama',
  'Cuba': 'America/Havana', 'Jamaica': 'America/Jamaica', 'Haiti': 'America/Port-au-Prince', 'Dominican Rep.': 'America/Santo_Domingo',
  'Puerto Rico': 'America/Puerto_Rico', 'Bahamas': 'America/Nassau', 'Bermuda': 'Atlantic/Bermuda', 'Barbados': 'America/Barbados',
  'Trinidad and Tobago': 'America/Port_of_Spain', 'Colombia': 'America/Bogota', 'Venezuela': 'America/Caracas', 'Guyana': 'America/Guyana',
  'Suriname': 'America/Paramaribo', 'Ecuador': 'America/Guayaquil', 'Peru': 'America/Lima', 'Bolivia': 'America/La_Paz',
  'Brazil': 'America/Sao_Paulo', 'Paraguay': 'America/Asuncion', 'Uruguay': 'America/Montevideo', 'Argentina': 'America/Argentina/Buenos_Aires',
  'Chile': 'America/Santiago', 'Falkland Is.': 'Atlantic/Stanley', 'Antigua and Barb.': 'America/Antigua', 'Anguilla': 'America/Anguilla',
  'Aruba': 'America/Aruba', 'Curaçao': 'America/Curacao', 'Cayman Is.': 'America/Cayman', 'Dominica': 'America/Dominica',
  'Grenada': 'America/Grenada', 'Montserrat': 'America/Montserrat', 'Saint Lucia': 'America/St_Lucia', 'St. Kitts and Nevis': 'America/St_Kitts',
  'St. Vin. and Gren.': 'America/St_Vincent', 'Sint Maarten': 'America/Lower_Princes', 'St-Martin': 'America/Marigot',
  'St-Barthélemy': 'America/St_Barthelemy', 'St. Pierre and Miquelon': 'America/Miquelon', 'Turks and Caicos Is.': 'America/Grand_Turk',
  'British Virgin Is.': 'America/Tortola', 'U.S. Virgin Is.': 'America/St_Thomas',

  // Europe
  'United Kingdom': 'Europe/London', 'Ireland': 'Europe/Dublin', 'France': 'Europe/Paris', 'Spain': 'Europe/Madrid', 'Portugal': 'Europe/Lisbon',
  'Andorra': 'Europe/Andorra', 'Monaco': 'Europe/Monaco', 'Belgium': 'Europe/Brussels', 'Netherlands': 'Europe/Amsterdam',
  'Luxembourg': 'Europe/Luxembourg', 'Germany': 'Europe/Berlin', 'Switzerland': 'Europe/Zurich', 'Liechtenstein': 'Europe/Vaduz',
  'Austria': 'Europe/Vienna', 'Italy': 'Europe/Rome', 'San Marino': 'Europe/San_Marino', 'Vatican': 'Europe/Vatican', 'Malta': 'Europe/Malta',
  'Denmark': 'Europe/Copenhagen', 'Norway': 'Europe/Oslo', 'Sweden': 'Europe/Stockholm', 'Finland': 'Europe/Helsinki', 'Åland': 'Europe/Mariehamn',
  'Iceland': 'Atlantic/Reykjavik', 'Faeroe Is.': 'Atlantic/Faroe', 'Estonia': 'Europe/Tallinn', 'Latvia': 'Europe/Riga', 'Lithuania': 'Europe/Vilnius',
  'Poland': 'Europe/Warsaw', 'Czechia': 'Europe/Prague', 'Slovakia': 'Europe/Bratislava', 'Hungary': 'Europe/Budapest', 'Slovenia': 'Europe/Ljubljana',
  'Croatia': 'Europe/Zagreb', 'Bosnia and Herz.': 'Europe/Sarajevo', 'Serbia': 'Europe/Belgrade', 'Montenegro': 'Europe/Podgorica',
  'Kosovo': 'Europe/Belgrade', 'Macedonia': 'Europe/Skopje', 'Albania': 'Europe/Tirane', 'Greece': 'Europe/Athens', 'Bulgaria': 'Europe/Sofia',
  'Romania': 'Europe/Bucharest', 'Moldova': 'Europe/Chisinau', 'Ukraine': 'Europe/Kyiv', 'Belarus': 'Europe/Minsk', 'Russia': 'Europe/Moscow',
  'Cyprus': 'Asia/Nicosia', 'N. Cyprus': 'Asia/Nicosia', 'Turkey': 'Europe/Istanbul', 'Guernsey': 'Europe/Guernsey', 'Jersey': 'Europe/Jersey',
  'Isle of Man': 'Europe/Isle_of_Man',

  // Middle East and Central Asia
  'Israel': 'Asia/Jerusalem', 'Palestine': 'Asia/Gaza', 'Lebanon': 'Asia/Beirut', 'Syria': 'Asia/Damascus', 'Jordan': 'Asia/Amman',
  'Iraq': 'Asia/Baghdad', 'Iran': 'Asia/Tehran', 'Kuwait': 'Asia/Kuwait', 'Saudi Arabia': 'Asia/Riyadh', 'Bahrain': 'Asia/Bahrain',
  'Qatar': 'Asia/Qatar', 'United Arab Emirates': 'Asia/Dubai', 'Oman': 'Asia/Muscat', 'Yemen': 'Asia/Aden', 'Armenia': 'Asia/Yerevan',
  'Azerbaijan': 'Asia/Baku', 'Georgia': 'Asia/Tbilisi', 'Kazakhstan': 'Asia/Almaty', 'Uzbekistan': 'Asia/Tashkent', 'Turkmenistan': 'Asia/Ashgabat',
  'Tajikistan': 'Asia/Dushanbe', 'Kyrgyzstan': 'Asia/Bishkek', 'Afghanistan': 'Asia/Kabul',

  // South, East and Southeast Asia
  'Pakistan': 'Asia/Karachi', 'India': 'Asia/Kolkata', 'Nepal': 'Asia/Kathmandu', 'Bhutan': 'Asia/Thimphu', 'Bangladesh': 'Asia/Dhaka',
  'Sri Lanka': 'Asia/Colombo', 'Maldives': 'Indian/Maldives', 'Myanmar': 'Asia/Yangon', 'Thailand': 'Asia/Bangkok', 'Laos': 'Asia/Vientiane',
  'Cambodia': 'Asia/Phnom_Penh', 'Vietnam': 'Asia/Ho_Chi_Minh', 'Malaysia': 'Asia/Kuala_Lumpur', 'Singapore': 'Asia/Singapore',
  'Brunei': 'Asia/Brunei', 'Indonesia': 'Asia/Jakarta', 'Philippines': 'Asia/Manila', 'Timor-Leste': 'Asia/Dili', 'China': 'Asia/Shanghai',
  'Hong Kong': 'Asia/Hong_Kong', 'Macao': 'Asia/Macau', 'Taiwan': 'Asia/Taipei', 'Mongolia': 'Asia/Ulaanbaatar', 'North Korea': 'Asia/Pyongyang',
  'South Korea': 'Asia/Seoul', 'Japan': 'Asia/Tokyo',

  // Africa
  'Morocco': 'Africa/Casablanca', 'W. Sahara': 'Africa/El_Aaiun', 'Algeria': 'Africa/Algiers', 'Tunisia': 'Africa/Tunis', 'Libya': 'Africa/Tripoli',
  'Egypt': 'Africa/Cairo', 'Sudan': 'Africa/Khartoum', 'S. Sudan': 'Africa/Juba', 'Ethiopia': 'Africa/Addis_Ababa', 'Eritrea': 'Africa/Asmara',
  'Djibouti': 'Africa/Djibouti', 'Somalia': 'Africa/Mogadishu', 'Somaliland': 'Africa/Mogadishu', 'Kenya': 'Africa/Nairobi', 'Uganda': 'Africa/Kampala',
  'Tanzania': 'Africa/Dar_es_Salaam', 'Rwanda': 'Africa/Kigali', 'Burundi': 'Africa/Bujumbura', 'Dem. Rep. Congo': 'Africa/Kinshasa',
  'Congo': 'Africa/Brazzaville', 'Gabon': 'Africa/Libreville', 'Eq. Guinea': 'Africa/Malabo', 'Cameroon': 'Africa/Douala',
  'Central African Rep.': 'Africa/Bangui', 'Chad': 'Africa/Ndjamena', 'Niger': 'Africa/Niamey', 'Nigeria': 'Africa/Lagos', 'Benin': 'Africa/Porto-Novo',
  'Togo': 'Africa/Lome', 'Ghana': 'Africa/Accra', "Côte d'Ivoire": 'Africa/Abidjan', 'Burkina Faso': 'Africa/Ouagadougou', 'Mali': 'Africa/Bamako',
  'Senegal': 'Africa/Dakar', 'Gambia': 'Africa/Banjul', 'Guinea-Bissau': 'Africa/Bissau', 'Guinea': 'Africa/Conakry', 'Sierra Leone': 'Africa/Freetown',
  'Liberia': 'Africa/Monrovia', 'Mauritania': 'Africa/Nouakchott', 'Cabo Verde': 'Atlantic/Cape_Verde', 'São Tomé and Principe': 'Africa/Sao_Tome',
  'Angola': 'Africa/Luanda', 'Zambia': 'Africa/Lusaka', 'Malawi': 'Africa/Blantyre', 'Mozambique': 'Africa/Maputo', 'Zimbabwe': 'Africa/Harare',
  'Botswana': 'Africa/Gaborone', 'Namibia': 'Africa/Windhoek', 'South Africa': 'Africa/Johannesburg', 'Lesotho': 'Africa/Maseru',
  'eSwatini': 'Africa/Mbabane', 'Madagascar': 'Indian/Antananarivo', 'Comoros': 'Indian/Comoro', 'Mauritius': 'Indian/Mauritius',
  'Seychelles': 'Indian/Mahe', 'Saint Helena': 'Atlantic/St_Helena',

  // Oceania
  'Australia': 'Australia/Sydney', 'New Zealand': 'Pacific/Auckland', 'Papua New Guinea': 'Pacific/Port_Moresby', 'Fiji': 'Pacific/Fiji',
  'Solomon Is.': 'Pacific/Guadalcanal', 'Vanuatu': 'Pacific/Efate', 'New Caledonia': 'Pacific/Noumea', 'Samoa': 'Pacific/Apia', 'Tonga': 'Pacific/Tongatapu',
  'Kiribati': 'Pacific/Tarawa', 'Marshall Is.': 'Pacific/Majuro', 'Micronesia': 'Pacific/Pohnpei', 'Palau': 'Pacific/Palau', 'Nauru': 'Pacific/Nauru',
  'Fr. Polynesia': 'Pacific/Tahiti', 'Cook Is.': 'Pacific/Rarotonga', 'Niue': 'Pacific/Niue', 'Pitcairn Is.': 'Pacific/Pitcairn',
  'American Samoa': 'Pacific/Pago_Pago', 'Guam': 'Pacific/Guam', 'N. Mariana Is.': 'Pacific/Saipan', 'Wallis and Futuna Is.': 'Pacific/Wallis',
  'Norfolk Island': 'Pacific/Norfolk',

  // US states and territories (key is the name without the "US:" prefix)
  'US:Alabama': 'America/Chicago', 'US:Alaska': 'America/Anchorage', 'US:Arizona': 'America/Phoenix', 'US:Arkansas': 'America/Chicago',
  'US:California': 'America/Los_Angeles', 'US:Colorado': 'America/Denver', 'US:Connecticut': 'America/New_York', 'US:Delaware': 'America/New_York',
  'US:District of Columbia': 'America/New_York', 'US:Florida': 'America/New_York', 'US:Georgia': 'America/New_York', 'US:Hawaii': 'Pacific/Honolulu',
  'US:Idaho': 'America/Boise', 'US:Illinois': 'America/Chicago', 'US:Indiana': 'America/Indiana/Indianapolis', 'US:Iowa': 'America/Chicago',
  'US:Kansas': 'America/Chicago', 'US:Kentucky': 'America/New_York', 'US:Louisiana': 'America/Chicago', 'US:Maine': 'America/New_York',
  'US:Maryland': 'America/New_York', 'US:Massachusetts': 'America/New_York', 'US:Michigan': 'America/Detroit', 'US:Minnesota': 'America/Chicago',
  'US:Mississippi': 'America/Chicago', 'US:Missouri': 'America/Chicago', 'US:Montana': 'America/Denver', 'US:Nebraska': 'America/Chicago',
  'US:Nevada': 'America/Los_Angeles', 'US:New Hampshire': 'America/New_York', 'US:New Jersey': 'America/New_York', 'US:New Mexico': 'America/Denver',
  'US:New York': 'America/New_York', 'US:North Carolina': 'America/New_York', 'US:North Dakota': 'America/Chicago', 'US:Ohio': 'America/New_York',
  'US:Oklahoma': 'America/Chicago', 'US:Oregon': 'America/Los_Angeles', 'US:Pennsylvania': 'America/New_York', 'US:Puerto Rico': 'America/Puerto_Rico',
  'US:Rhode Island': 'America/New_York', 'US:South Carolina': 'America/New_York', 'US:South Dakota': 'America/Chicago', 'US:Tennessee': 'America/Chicago',
  'US:Texas': 'America/Chicago', 'US:Utah': 'America/Denver', 'US:Vermont': 'America/New_York', 'US:Virginia': 'America/New_York',
  'US:Washington': 'America/Los_Angeles', 'US:West Virginia': 'America/New_York', 'US:Wisconsin': 'America/Chicago', 'US:Wyoming': 'America/Denver',
  'US:Guam': 'Pacific/Guam', 'US:American Samoa': 'Pacific/Pago_Pago', 'US:United States Virgin Islands': 'America/St_Thomas',
  'US:Commonwealth of the Northern Mariana Islands': 'Pacific/Saipan',
};
