export type PitchType = 'FLAT_HIGHWAY' | 'PACE_BOUNCE' | 'SPIN_TURNER' | 'BALANCED';

export interface FranchiseDefinition {
  code: string;
  name: string;
  shortName: string;
  emoji: string;
  colorHex: string;
  homeVenue: string;
  venueCapacity: number;
  homePitchType: PitchType;
  motto: string;
  titlesCount: number;
}

export const IPL_FRANCHISES: readonly FranchiseDefinition[] = [
  {
    code: 'MI',
    name: 'Mumbai Indians',
    shortName: 'Mumbai',
    emoji: '💙',
    colorHex: '#004BA0',
    homeVenue: 'Wankhede Stadium, Mumbai',
    venueCapacity: 33108,
    homePitchType: 'FLAT_HIGHWAY',
    motto: 'Duniya Hila Denge',
    titlesCount: 5,
  },
  {
    code: 'CSK',
    name: 'Chennai Super Kings',
    shortName: 'Chennai',
    emoji: '💛',
    colorHex: '#F9CD05',
    homeVenue: 'MA Chidambaram Stadium, Chepauk',
    venueCapacity: 38200,
    homePitchType: 'SPIN_TURNER',
    motto: 'Whistle Podu',
    titlesCount: 5,
  },
  {
    code: 'RCB',
    name: 'Royal Challengers Bengaluru',
    shortName: 'Bengaluru',
    emoji: '❤️',
    colorHex: '#EC1C24',
    homeVenue: 'M. Chinnaswamy Stadium, Bengaluru',
    venueCapacity: 40000,
    homePitchType: 'FLAT_HIGHWAY',
    motto: 'Play Bold',
    titlesCount: 1,
  },
  {
    code: 'KKR',
    name: 'Kolkata Knight Riders',
    shortName: 'Kolkata',
    emoji: '💜',
    colorHex: '#3A225D',
    homeVenue: 'Eden Gardens, Kolkata',
    venueCapacity: 68000,
    homePitchType: 'BALANCED',
    motto: 'Korbo Lorbo Jeetbo',
    titlesCount: 3,
  },
  {
    code: 'SRH',
    name: 'Sunrisers Hyderabad',
    shortName: 'Hyderabad',
    emoji: '🧡',
    colorHex: '#FF822A',
    homeVenue: 'Rajiv Gandhi Intl. Stadium, Uppal',
    venueCapacity: 55000,
    homePitchType: 'FLAT_HIGHWAY',
    motto: 'Rise Up To Every Challenge',
    titlesCount: 1,
  },
  {
    code: 'DC',
    name: 'Delhi Capitals',
    shortName: 'Delhi',
    emoji: '🔵',
    colorHex: '#0078BC',
    homeVenue: 'Arun Jaitley Stadium, Delhi',
    venueCapacity: 41842,
    homePitchType: 'BALANCED',
    motto: 'Roar Macha',
    titlesCount: 0,
  },
  {
    code: 'RR',
    name: 'Rajasthan Royals',
    shortName: 'Rajasthan',
    emoji: '🩷',
    colorHex: '#EA1A85',
    homeVenue: 'Sawai Mansingh Stadium, Jaipur',
    venueCapacity: 30000,
    homePitchType: 'BALANCED',
    motto: 'Halla Bol',
    titlesCount: 1,
  },
  {
    code: 'PBKS',
    name: 'Punjab Kings',
    shortName: 'Punjab',
    emoji: '❤️‍🔥',
    colorHex: '#ED1B24',
    homeVenue: 'Maharaja Yadavindra Singh Stadium, Mullanpur',
    venueCapacity: 38000,
    homePitchType: 'PACE_BOUNCE',
    motto: 'Sadda Punjab',
    titlesCount: 0,
  },
  {
    code: 'LSG',
    name: 'Lucknow Super Giants',
    shortName: 'Lucknow',
    emoji: '🩵',
    colorHex: '#00AEEF',
    homeVenue: 'BRSABV Ekana Cricket Stadium, Lucknow',
    venueCapacity: 50000,
    homePitchType: 'SPIN_TURNER',
    motto: 'Ab Apni Baari Hai',
    titlesCount: 0,
  },
  {
    code: 'GT',
    name: 'Gujarat Titans',
    shortName: 'Gujarat',
    emoji: '🖤',
    colorHex: '#1B2133',
    homeVenue: 'Narendra Modi Stadium, Ahmedabad',
    venueCapacity: 132000,
    homePitchType: 'PACE_BOUNCE',
    motto: 'Aava De',
    titlesCount: 1,
  },
  {
    code: 'KTK',
    name: 'Kochi Tuskers Kerala',
    shortName: 'Kochi',
    emoji: '🐘',
    colorHex: '#7C3AED',
    homeVenue: 'Jawaharlal Nehru Stadium, Kochi',
    venueCapacity: 40000,
    homePitchType: 'SPIN_TURNER',
    motto: 'Tuskers On The Charge',
    titlesCount: 0,
  },
  {
    code: 'RPS',
    name: 'Rising Pune Supergiant',
    shortName: 'Pune',
    emoji: '🦅',
    colorHex: '#C026D3',
    homeVenue: 'MCA Stadium, Pune',
    venueCapacity: 37406,
    homePitchType: 'BALANCED',
    motto: 'Rising To Glory',
    titlesCount: 0,
  },
] as const;

export const STADIUM_CHANNEL_SLUGS: Record<string, string> = {
  MI: 'wankhede-mumbai',
  CSK: 'chepauk-chennai',
  RCB: 'chinnaswamy-bengaluru',
  KKR: 'eden-gardens-kolkata',
  SRH: 'uppal-hyderabad',
  DC: 'arun-jaitley-delhi',
  RR: 'sawai-mansingh-jaipur',
  PBKS: 'mullanpur-punjab',
  LSG: 'ekana-lucknow',
  GT: 'narendra-modi-ahmedabad',
  KTK: 'jln-kochi',
  RPS: 'mca-pune',
};

export const FRANCHISE_MAP = new Map<string, FranchiseDefinition>(
  IPL_FRANCHISES.map((f) => [f.code, f])
);

export function resolveTeamCode(input: string): string | null {
  const norm = input.trim().toUpperCase();
  if (FRANCHISE_MAP.has(norm)) return norm;

  const aliases: Record<string, string> = {
    MUMBAI: 'MI',
    CHENNAI: 'CSK',
    BANGALORE: 'RCB',
    BENGALURU: 'RCB',
    KOLKATA: 'KKR',
    HYDERABAD: 'SRH',
    DELHI: 'DC',
    RAJASTHAN: 'RR',
    PUNJAB: 'PBKS',
    KXIP: 'PBKS',
    LUCKNOW: 'LSG',
    GUJARAT: 'GT',
    KOCHI: 'KTK',
    TUSKERS: 'KTK',
    KERALA: 'KTK',
    KOCHITUSKERS: 'KTK',
    KOCHITUSKERSKERALA: 'KTK',
    PUNE: 'RPS',
    SUPERGIANT: 'RPS',
    SUPERGIANTS: 'RPS',
    RISINGPUNE: 'RPS',
    RISINGPUNESUPERGIANT: 'RPS',
    RISINGPUNESUPERGIANTS: 'RPS',
  };
  const compact = norm.replace(/[^A-Z0-9]/g, '');
  if (aliases[norm] || aliases[compact]) return aliases[norm] || aliases[compact];

  const found = IPL_FRANCHISES.find(
    (f) => f.name.toUpperCase().includes(norm) || f.shortName.toUpperCase() === norm
  );
  return found ? found.code : null;
}
