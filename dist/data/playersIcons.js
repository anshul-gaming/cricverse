import { ICON_AUCTION_SET, ICON_PICK_FEE_LAKHS } from '../config/constants.js';
import { definePlayer } from './playerTypes.js';
function makeIcon(teamCode, eraNote, input, exclusiveNote) {
    return {
        teamCode,
        eraNote,
        exclusiveNote,
        player: definePlayer({
            ...input,
            defaultTeamCode: teamCode,
            auctionSet: ICON_AUCTION_SET,
            basePriceLakhs: ICON_PICK_FEE_LAKHS,
        }),
    };
}
const WORLD_UNIQUE_ICON_DEFINITIONS = [
    // ================= SA20 LEGENDS =================
    makeIcon('MICT', 'SA Proteas Captain & Test/T20 Legend', {
        name: 'Graeme Smith', country: 'South Africa', age: 40, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 90, batPower: 88, batTiming: 93,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 24, spinControl: 24,
        fieldingOvr: 88, keepingOvr: 20, temperament: 96, fitness: 85,
    }),
    makeIcon('DSG', 'Durban / Dolphins Proteas All-Time Run Machine', {
        name: 'Hashim Amla', country: 'South Africa', age: 40, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 93, batVsSpin: 92, batPower: 82, batTiming: 97,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 86, keepingOvr: 20, temperament: 95, fitness: 86,
    }),
    makeIcon('DSG', 'KwaZulu-Natal & SA All-Rounder Strike Legend', {
        name: 'Shaun Pollock', country: 'South Africa', age: 41, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 80, batVsSpin: 78, batPower: 82, batTiming: 80,
        paceSpeed: 88, paceSwing: 97, paceDeath: 94, spinTurn: 20, spinControl: 22,
        fieldingOvr: 88, keepingOvr: 20, temperament: 96, fitness: 85,
    }),
    makeIcon('DSG', 'Zulu Spearhead & World Cup 1999 MVP Titan', {
        name: 'Lance Klusener', country: 'South Africa', age: 41, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'LHB', battingOrderHint: 'FINISHER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 92, batVsSpin: 90, batPower: 96, batTiming: 90,
        paceSpeed: 87, paceSwing: 90, paceDeath: 90, spinTurn: 20, spinControl: 22,
        fieldingOvr: 86, keepingOvr: 20, temperament: 94, fitness: 85,
    }),
    makeIcon('SEC', 'Eastern Cape Express Fast Bowling Icon', {
        name: 'Makhaya Ntini', country: 'South Africa', age: 40, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 28, batVsSpin: 26, batPower: 30, batTiming: 26,
        paceSpeed: 94, paceSwing: 93, paceDeath: 90, spinTurn: 20, spinControl: 20,
        fieldingOvr: 84, keepingOvr: 20, temperament: 92, fitness: 88,
    }),
    makeIcon('SEC', 'Eastern Cape White-Lightning Pace Demon', {
        name: 'Allan Donald', country: 'South Africa', age: 41, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 28, batVsSpin: 26, batPower: 30, batTiming: 26,
        paceSpeed: 97, paceSwing: 94, paceDeath: 90, spinTurn: 20, spinControl: 20,
        fieldingOvr: 83, keepingOvr: 20, temperament: 94, fitness: 85,
    }),
    makeIcon('PC', 'Pretoria / Titans Proteas Wicketkeeper Captain', {
        name: 'Mark Boucher', country: 'South Africa', age: 40, primaryRole: 'WICKETKEEPER',
        battingHand: 'RHB', battingOrderHint: 'FINISHER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 89, batVsSpin: 88, batPower: 91, batTiming: 89,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 92, keepingOvr: 96, temperament: 95, fitness: 87,
    }),
    makeIcon('PR', 'Cape / Paarl Six-Sixes Explosive Opener', {
        name: 'Herschelle Gibbs', country: 'South Africa', age: 39, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 90, batPower: 94, batTiming: 92,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 94, keepingOvr: 20, temperament: 90, fitness: 86,
    }),
    // ================= BBL LEGENDS =================
    makeIcon('HUR', 'Hobart Hurricanes Mentor & World Champion Captain', {
        name: 'Ricky Ponting', country: 'Australia', age: 40, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 95, batVsSpin: 91, batPower: 90, batTiming: 95,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 96, keepingOvr: 20, temperament: 96, fitness: 87,
    }),
    makeIcon('THU', 'Sydney / Australia Metronome Seam King', {
        name: 'Glenn McGrath', country: 'Australia', age: 40, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 26, batVsSpin: 24, batPower: 26, batTiming: 26,
        paceSpeed: 89, paceSwing: 97, paceDeath: 95, spinTurn: 20, spinControl: 20,
        fieldingOvr: 82, keepingOvr: 20, temperament: 96, fitness: 85,
    }),
    makeIcon('STA', 'Melbourne Stars Legend & Clutch World Cup Captain', {
        name: 'Michael Clarke', country: 'Australia', age: 38, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'LEFT_ARM_ORTHODOX',
        batVsPace: 92, batVsSpin: 93, batPower: 86, batTiming: 96,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 62, spinControl: 64,
        fieldingOvr: 92, keepingOvr: 20, temperament: 95, fitness: 85,
    }),
    makeIcon('HEA', 'Queensland BBL Champion All-Round Powerhouse', {
        name: 'Andrew Symonds', country: 'Australia', age: 39, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'FINISHER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 91, batVsSpin: 92, batPower: 96, batTiming: 89,
        paceSpeed: 83, paceSwing: 84, paceDeath: 85, spinTurn: 70, spinControl: 72,
        fieldingOvr: 96, keepingOvr: 20, temperament: 92, fitness: 87,
    }),
    makeIcon('SCO', 'Perth Scorchers Left-Arm Chinaman Icon', {
        name: 'Brad Hogg', country: 'Australia', age: 42, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'LEFT_ARM_CHINAMAN',
        batVsPace: 42, batVsSpin: 42, batPower: 46, batTiming: 42,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 94, spinControl: 92,
        fieldingOvr: 86, keepingOvr: 20, temperament: 93, fitness: 88,
    }),
    // ================= PSL LEGENDS =================
    makeIcon('KK', 'Sultan of Swing • All-Time Left-Arm Pace Goat', {
        name: 'Wasim Akram', country: 'Pakistan', age: 40, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_FAST',
        batVsPace: 68, batVsSpin: 66, batPower: 76, batTiming: 66,
        paceSpeed: 93, paceSwing: 98, paceDeath: 96, spinTurn: 20, spinControl: 20,
        fieldingOvr: 84, keepingOvr: 20, temperament: 96, fitness: 85,
    }),
    makeIcon('IU', 'The Burewala Express & Reverse-Swing Master', {
        name: 'Waqar Younis', country: 'Pakistan', age: 40, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 30, batVsSpin: 26, batPower: 34, batTiming: 28,
        paceSpeed: 95, paceSwing: 95, paceDeath: 96, spinTurn: 20, spinControl: 20,
        fieldingOvr: 81, keepingOvr: 20, temperament: 94, fitness: 84,
    }),
    makeIcon('PZ', 'Boom Boom • 2009 T20WC MVP All-Round Legend', {
        name: 'Shahid Afridi', country: 'Pakistan', age: 39, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'FINISHER',
        bowlingCategory: 'SPIN', bowlingStyle: 'LEG_SPIN',
        batVsPace: 87, batVsSpin: 89, batPower: 98, batTiming: 83,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 91, spinControl: 90,
        fieldingOvr: 87, keepingOvr: 20, temperament: 91, fitness: 86,
    }),
    makeIcon('KK', '2× PSL Champion All-Rounder & T20 Stalwart', {
        name: 'Shoaib Malik', country: 'Pakistan', age: 40, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER',
        bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 88, batVsSpin: 93, batPower: 87, batTiming: 92,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 83, spinControl: 89,
        fieldingOvr: 89, keepingOvr: 20, temperament: 95, fitness: 88,
    }),
    makeIcon('IU', '2× PSL Title Winning Captain & Anchor', {
        name: 'Misbah-ul-Haq', country: 'Pakistan', age: 42, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 91, batVsSpin: 92, batPower: 90, batTiming: 92,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 84, keepingOvr: 20, temperament: 97, fitness: 87,
    }),
    makeIcon('PZ', '2009 T20 World Cup Winning Captain', {
        name: 'Younis Khan', country: 'Pakistan', age: 40, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 91, batVsSpin: 94, batPower: 85, batTiming: 95,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 24, spinControl: 24,
        fieldingOvr: 92, keepingOvr: 20, temperament: 96, fitness: 86,
    }),
    makeIcon('IU', 'Doosra Wizard & T20 Number-One Spinner Era', {
        name: 'Saeed Ajmal', country: 'Pakistan', age: 39, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 32, batVsSpin: 30, batPower: 34, batTiming: 30,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 96, spinControl: 94,
        fieldingOvr: 80, keepingOvr: 20, temperament: 93, fitness: 83,
    }),
    makeIcon('LQ', 'Rawalpindi Express • Fastest Pace Icon', {
        name: 'Shoaib Akhtar', country: 'Pakistan', age: 38, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 38, batVsSpin: 34, batPower: 48, batTiming: 34,
        paceSpeed: 99, paceSwing: 92, paceDeath: 89, spinTurn: 20, spinControl: 20,
        fieldingOvr: 81, keepingOvr: 20, temperament: 91, fitness: 81,
    }),
    makeIcon('MS', 'Sultan Powerplay Off-Spinner & Captain ("Professor")', {
        name: 'Mohammad Hafeez', country: 'Pakistan', age: 40, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'TOP_ORDER',
        bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 89, batVsSpin: 91, batPower: 88, batTiming: 91,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 86, spinControl: 92,
        fieldingOvr: 86, keepingOvr: 20, temperament: 93, fitness: 85,
    }),
    // ================= CPL LEGENDS =================
    makeIcon('TKR', 'Trinidad Prince • Elegant Left-Hand Genius', {
        name: 'Brian Lara', country: 'West Indies', age: 41, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 93, batVsSpin: 96, batPower: 90, batTiming: 97,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 87, keepingOvr: 20, temperament: 95, fitness: 84,
    }),
    makeIcon('ABF', 'Antigua Master Blaster • Fearless Icon', {
        name: 'Viv Richards', country: 'West Indies', age: 41, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 94, batVsSpin: 93, batPower: 96, batTiming: 93,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 62, spinControl: 66,
        fieldingOvr: 92, keepingOvr: 20, temperament: 97, fitness: 86,
    }),
    makeIcon('ABF', 'Antigua Towering Pace Destroyer', {
        name: 'Curtly Ambrose', country: 'West Indies', age: 40, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 36, batVsSpin: 32, batPower: 38, batTiming: 34,
        paceSpeed: 93, paceSwing: 96, paceDeath: 95, spinTurn: 20, spinControl: 20,
        fieldingOvr: 83, keepingOvr: 20, temperament: 96, fitness: 86,
    }),
    makeIcon('GAW', 'Guyana Unbeatable Anchor & Caribbean Run Legend', {
        name: 'Shivnarine Chanderpaul', country: 'West Indies', age: 41, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 94, batPower: 83, batTiming: 96,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 86, keepingOvr: 20, temperament: 97, fitness: 86,
    }),
    makeIcon('SLK', 'Saint Lucia 2× T20WC Winning Captain & Ground Namesake', {
        name: 'Darren Sammy', country: 'West Indies', age: 38, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'FINISHER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 87, batVsSpin: 86, batPower: 94, batTiming: 85,
        paceSpeed: 84, paceSwing: 87, paceDeath: 89, spinTurn: 20, spinControl: 22,
        fieldingOvr: 92, keepingOvr: 20, temperament: 97, fitness: 87,
    }),
    makeIcon('SKNP', 'CPL Run-Machine Opener & Champion', {
        name: 'Lendl Simmons', country: 'West Indies', age: 39, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 91, batVsSpin: 91, batPower: 92, batTiming: 91,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 86, keepingOvr: 65, temperament: 93, fitness: 85,
    }),
    // ================= ENGLAND / HUNDRED LEGENDS =================
    makeIcon('LS', 'England All-Time Run Legend & Essex Maestro', {
        name: 'Alastair Cook', country: 'England', age: 39, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 91, batPower: 83, batTiming: 96,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 88, keepingOvr: 20, temperament: 96, fitness: 87,
    }),
    makeIcon('LS', '2019 World Cup Captain & London Spirit Boss', {
        name: 'Eoin Morgan', country: 'England', age: 38, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 91, batVsSpin: 91, batPower: 93, batTiming: 91,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 89, keepingOvr: 20, temperament: 97, fitness: 85,
    }),
    makeIcon('MO', 'Lancashire Superhero All-Rounder & Ashes Icon', {
        name: 'Andrew Flintoff', country: 'England', age: 38, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'FINISHER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 89, batVsSpin: 87, batPower: 95, batTiming: 86,
        paceSpeed: 93, paceSwing: 92, paceDeath: 90, spinTurn: 20, spinControl: 22,
        fieldingOvr: 89, keepingOvr: 20, temperament: 94, fitness: 84,
    }),
    makeIcon('TR', 'Nottinghamshire & Trent Bridge Swing Giant', {
        name: 'Stuart Broad', country: 'England', age: 39, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 54, batVsSpin: 48, batPower: 60, batTiming: 50,
        paceSpeed: 89, paceSwing: 96, paceDeath: 93, spinTurn: 20, spinControl: 20,
        fieldingOvr: 83, keepingOvr: 20, temperament: 96, fitness: 86,
    }),
    makeIcon('BPH', 'Warwickshire / Edgbaston Classic Cover-Drive Maestro', {
        name: 'Ian Bell', country: 'England', age: 39, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 91, batVsSpin: 92, batPower: 84, batTiming: 96,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 89, keepingOvr: 20, temperament: 94, fitness: 86,
    }),
    makeIcon('TR', 'T20WC Champion & Trent Bridge Off-Spin King', {
        name: 'Graeme Swann', country: 'England', age: 38, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 56, batVsSpin: 56, batPower: 60, batTiming: 54,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 94, spinControl: 94,
        fieldingOvr: 89, keepingOvr: 20, temperament: 93, fitness: 85,
    }),
];
function makeIplIcon(teamCode, eraNote, input, exclusiveNote) {
    return makeIcon(teamCode, eraNote, input, exclusiveNote);
}
/**
 * Curated All-Time Franchise Icon Legends (4 per team × 12 franchises = 48 IPL Legends + World League Legends).
 * Every Icon is calibrated to 91–92 OVR with zero duplicates against the active auction pool
 * and zero CSK/RR overlap in Rising Pune Supergiant's (RPS) list.
 */
export const FRANCHISE_ICON_DEFINITIONS = [
    // ================= MI =================
    makeIcon('MI', '2008–2013 • 2,334 Runs • MI Icon', {
        name: 'Sachin Tendulkar', country: 'India', age: 40, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'SPIN', bowlingStyle: 'LEG_SPIN',
        batVsPace: 92, batVsSpin: 91, batPower: 86, batTiming: 95,
        paceSpeed: 24, paceSwing: 24, paceDeath: 20, spinTurn: 52, spinControl: 54,
        fieldingOvr: 86, keepingOvr: 20, temperament: 95, fitness: 84,
    }),
    makeIcon('MI', '2009–2019 • 170 Wkts • 4× Title Yorker King', {
        name: 'Lasith Malinga', country: 'Sri Lanka', age: 36, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 30, batVsSpin: 26, batPower: 38, batTiming: 26,
        paceSpeed: 93, paceSwing: 90, paceDeath: 97, spinTurn: 20, spinControl: 20,
        fieldingOvr: 80, keepingOvr: 20, temperament: 94, fitness: 84,
    }),
    makeIcon('MI', '2010–2022 • 5× Title Finisher & Clutch All-Rounder', {
        name: 'Kieron Pollard', country: 'West Indies', age: 36, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'FINISHER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 92, batVsSpin: 89, batPower: 97, batTiming: 90,
        paceSpeed: 84, paceSwing: 84, paceDeath: 89, spinTurn: 22, spinControl: 22,
        fieldingOvr: 92, keepingOvr: 20, temperament: 93, fitness: 86,
    }),
    makeIcon('MI', '2008–2017 • 3× MI Title Off-Spin General', {
        name: 'Harbhajan Singh', country: 'India', age: 38, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 58, batVsSpin: 56, batPower: 68, batTiming: 54,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 91, spinControl: 92,
        fieldingOvr: 83, keepingOvr: 20, temperament: 92, fitness: 83,
    }),
    // ================= CSK =================
    makeIcon('CSK', '2008–2021 • 4,687 CSK Runs • Mr. IPL', {
        name: 'Suresh Raina', country: 'India', age: 35, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 92, batVsSpin: 93, batPower: 91, batTiming: 93,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 56, spinControl: 58,
        fieldingOvr: 94, keepingOvr: 22, temperament: 93, fitness: 88,
    }),
    makeIcon('CSK', '2011–2022 • 2× Purple Cap Death Genius', {
        name: 'Dwayne Bravo', country: 'West Indies', age: 39, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'FINISHER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 87, batVsSpin: 86, batPower: 90, batTiming: 85,
        paceSpeed: 89, paceSwing: 92, paceDeath: 97, spinTurn: 20, spinControl: 22,
        fieldingOvr: 90, keepingOvr: 20, temperament: 93, fitness: 86,
    }),
    makeIcon('CSK', '2008–2010 • Orange Cap Opener & Mongoose Destroyer', {
        name: 'Matthew Hayden', country: 'Australia', age: 39, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 90, batPower: 94, batTiming: 89,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 84, keepingOvr: 20, temperament: 92, fitness: 84,
    }),
    makeIcon('CSK', '2008–2015 • Mr. Cricket Anchor & Orange Cap', {
        name: 'Michael Hussey', country: 'Australia', age: 38, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 91, batPower: 86, batTiming: 95,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 87, keepingOvr: 20, temperament: 94, fitness: 86,
    }),
    // ================= RCB =================
    makeIcon('RCB', '2011–2021 • 4,491 RCB Runs • Mr. 360', {
        name: 'AB de Villiers', country: 'South Africa', age: 37, primaryRole: 'WICKETKEEPER',
        battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 92, batPower: 94, batTiming: 94,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 94, keepingOvr: 88, temperament: 93, fitness: 87,
    }),
    makeIcon('RCB', '2011–2017 • Universe Boss • 175* Sixes Legend', {
        name: 'Chris Gayle', country: 'West Indies', age: 40, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 93, batVsSpin: 90, batPower: 98, batTiming: 89,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 54, spinControl: 56,
        fieldingOvr: 80, keepingOvr: 20, temperament: 91, fitness: 82,
    }),
    makeIcon('RCB', '2008–2010 • RCB Captain & 5/5 Bowling Legend', {
        name: 'Anil Kumble', country: 'India', age: 40, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'LEG_SPIN',
        batVsPace: 40, batVsSpin: 42, batPower: 40, batTiming: 42,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 90, spinControl: 94,
        fieldingOvr: 81, keepingOvr: 20, temperament: 95, fitness: 82,
    }),
    makeIcon('RCB', '2011–2013 • RCB 2011 Finalist Captain & Spin Marshal', {
        name: 'Daniel Vettori', country: 'New Zealand', age: 36, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER',
        bowlingCategory: 'SPIN', bowlingStyle: 'LEFT_ARM_ORTHODOX',
        batVsPace: 81, batVsSpin: 82, batPower: 78, batTiming: 84,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 93, spinControl: 96,
        fieldingOvr: 88, keepingOvr: 20, temperament: 95, fitness: 85,
    }),
    // ================= KKR =================
    makeIcon('KKR', '2011–2017 • 2× Title Winning Captain', {
        name: 'Gautam Gambhir', country: 'India', age: 36, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 93, batPower: 87, batTiming: 95,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 86, keepingOvr: 20, temperament: 96, fitness: 85,
    }),
    makeIcon('KKR', '2011–2014 • 2× Title All-Rounder Titan', {
        name: 'Jacques Kallis', country: 'South Africa', age: 38, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'TOP_ORDER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 93, batVsSpin: 92, batPower: 90, batTiming: 95,
        paceSpeed: 88, paceSwing: 90, paceDeath: 87, spinTurn: 20, spinControl: 22,
        fieldingOvr: 90, keepingOvr: 20, temperament: 95, fitness: 85,
    }),
    makeIcon('KKR', '2008–2013 • 158* IPL Opener Explosion', {
        name: 'Brendon McCullum', country: 'New Zealand', age: 37, primaryRole: 'WICKETKEEPER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 89, batPower: 94, batTiming: 89,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 90, keepingOvr: 89, temperament: 92, fitness: 86,
    }),
    makeIcon('KKR', '2011–2013 • Express Pace Spearhead & 2012 Winner', {
        name: 'Brett Lee', country: 'Australia', age: 37, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 52, batVsSpin: 48, batPower: 58, batTiming: 48,
        paceSpeed: 96, paceSwing: 91, paceDeath: 89, spinTurn: 20, spinControl: 20,
        fieldingOvr: 85, keepingOvr: 20, temperament: 91, fitness: 86,
    }),
    // ================= SRH =================
    makeIcon('SRH', '2014–2021 • 3× Orange Cap & 2016 Title Captain', {
        name: 'David Warner', country: 'Australia', age: 37, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 90, batPower: 92, batTiming: 91,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 89, keepingOvr: 20, temperament: 93, fitness: 88,
    }),
    makeIcon('SRH', '2013–2018 • SRH Opening Machine & Title Hero', {
        name: 'Shikhar Dhawan', country: 'India', age: 38, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 93, batVsSpin: 92, batPower: 89, batTiming: 94,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 88, keepingOvr: 20, temperament: 92, fitness: 86,
    }),
    makeIcon('SRH', '2008–2010 • Deccan Heritage 2009 Title Captain', {
        name: 'Adam Gilchrist', country: 'Australia', age: 39, primaryRole: 'WICKETKEEPER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 89, batPower: 94, batTiming: 90,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 87, keepingOvr: 92, temperament: 93, fitness: 84,
    }),
    makeIcon('SRH', '2011–2015 • Deccan + SRH Pace Legend', {
        name: 'Dale Steyn', country: 'South Africa', age: 37, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 40, batVsSpin: 36, batPower: 44, batTiming: 38,
        paceSpeed: 95, paceSwing: 94, paceDeath: 89, spinTurn: 20, spinControl: 20,
        fieldingOvr: 85, keepingOvr: 20, temperament: 92, fitness: 85,
    }),
    // ================= DC =================
    makeIcon('DC', '2008–2013 • Delhi Captain & Powerplay Fearmonger', {
        name: 'Virender Sehwag', country: 'India', age: 37, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 93, batVsSpin: 94, batPower: 96, batTiming: 90,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 50, spinControl: 50,
        fieldingOvr: 83, keepingOvr: 20, temperament: 91, fitness: 83,
    }),
    makeIcon('DC', '2008–2021 • 174 IPL Wkts & 3× Hat-Trick Legend', {
        name: 'Amit Mishra', country: 'India', age: 40, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'LEG_SPIN',
        batVsPace: 48, batVsSpin: 46, batPower: 48, batTiming: 46,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 92, spinControl: 92,
        fieldingOvr: 80, keepingOvr: 20, temperament: 92, fitness: 81,
    }),
    makeIcon('DC', '2011–2013 • 2012 Purple Cap Giant', {
        name: 'Morne Morkel', country: 'South Africa', age: 36, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 36, batVsSpin: 32, batPower: 40, batTiming: 34,
        paceSpeed: 93, paceSwing: 92, paceDeath: 91, spinTurn: 20, spinControl: 20,
        fieldingOvr: 83, keepingOvr: 20, temperament: 91, fitness: 85,
    }),
    makeIcon('DC', '2014–2017 • Delhi Captain & All-Phase Finisher', {
        name: 'JP Duminy', country: 'South Africa', age: 35, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'LHB', battingOrderHint: 'MIDDLE_ORDER',
        bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 91, batVsSpin: 93, batPower: 90, batTiming: 93,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 85, spinControl: 88,
        fieldingOvr: 89, keepingOvr: 22, temperament: 93, fitness: 86,
    }),
    // ================= RR =================
    makeIcon('RR', '2008–2011 • Inaugural Champion Captain & Spin Wizard', {
        name: 'Shane Warne', country: 'Australia', age: 41, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'LEG_SPIN',
        batVsPace: 52, batVsSpin: 50, batPower: 52, batTiming: 52,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 96, spinControl: 90,
        fieldingOvr: 82, keepingOvr: 20, temperament: 96, fitness: 81,
    }),
    makeIcon('RR', '2008–2015 • 2× IPL MVP & RR Title Hero', {
        name: 'Shane Watson', country: 'Australia', age: 38, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'OPENER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 93, batVsSpin: 91, batPower: 95, batTiming: 92,
        paceSpeed: 89, paceSwing: 90, paceDeath: 88, spinTurn: 20, spinControl: 22,
        fieldingOvr: 87, keepingOvr: 20, temperament: 94, fitness: 85,
    }),
    makeIcon('RR', '2011–2013 • RR Captain & Top-Order Wall', {
        name: 'Rahul Dravid', country: 'India', age: 40, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 92, batPower: 84, batTiming: 96,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 88, keepingOvr: 45, temperament: 97, fitness: 84,
    }),
    makeIcon('RR', '2008–2010 • 2008 Final POTM & Six-Hitting Dynamo', {
        name: 'Yusuf Pathan', country: 'India', age: 38, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'RHB', battingOrderHint: 'FINISHER',
        bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 91, batVsSpin: 95, batPower: 98, batTiming: 89,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 87, spinControl: 88,
        fieldingOvr: 85, keepingOvr: 20, temperament: 92, fitness: 83,
    }),
    // ================= PBKS =================
    makeIcon('PBKS', '2008–2018 • Punjab Captain & Match-Winning All-Rounder', {
        name: 'Yuvraj Singh', country: 'India', age: 37, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'SPIN_ALL_ROUNDER', battingHand: 'LHB', battingOrderHint: 'MIDDLE_ORDER',
        bowlingCategory: 'SPIN', bowlingStyle: 'LEFT_ARM_ORTHODOX',
        batVsPace: 93, batVsSpin: 93, batPower: 96, batTiming: 93,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 85, spinControl: 86,
        fieldingOvr: 91, keepingOvr: 20, temperament: 94, fitness: 85,
    }),
    makeIcon('PBKS', '2008–2017 • 2008 Orange Cap Winner (616 Runs)', {
        name: 'Shaun Marsh', country: 'Australia', age: 38, primaryRole: 'BATTER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 90, batPower: 88, batTiming: 94,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 86, keepingOvr: 20, temperament: 91, fitness: 84,
    }),
    makeIcon('PBKS', '2008–2010 • KXIP Captain & Class Keeper-Bat', {
        name: 'Kumar Sangakkara', country: 'Sri Lanka', age: 38, primaryRole: 'WICKETKEEPER',
        battingHand: 'LHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 91, batVsSpin: 92, batPower: 85, batTiming: 95,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 87, keepingOvr: 91, temperament: 95, fitness: 85,
    }),
    makeIcon('PBKS', '2014–2016 • 2014 IPL Finalist Left-Arm Thunderbolt', {
        name: 'Mitchell Johnson', country: 'Australia', age: 37, primaryRole: 'BOWLER',
        battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_FAST',
        batVsPace: 56, batVsSpin: 50, batPower: 64, batTiming: 52,
        paceSpeed: 96, paceSwing: 90, paceDeath: 89, spinTurn: 20, spinControl: 20,
        fieldingOvr: 85, keepingOvr: 20, temperament: 92, fitness: 86,
    }),
    // ================= GT =================
    makeIcon('GT', 'Gujarat Titans Title Coach & 2× IPL Champion Left-Arm Swing', {
        name: 'Ashish Nehra', country: 'India', age: 38, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_FAST',
        batVsPace: 28, batVsSpin: 26, batPower: 30, batTiming: 26,
        paceSpeed: 90, paceSwing: 94, paceDeath: 92, spinTurn: 20, spinControl: 20,
        fieldingOvr: 80, keepingOvr: 20, temperament: 93, fitness: 81,
    }),
    makeIcon('GT', 'Gujarat Lions Star • 2016-17 Run-Getter & Finisher', {
        name: 'Dinesh Karthik', country: 'India', age: 39, primaryRole: 'WICKETKEEPER',
        battingHand: 'RHB', battingOrderHint: 'FINISHER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 91, batVsSpin: 91, batPower: 91, batTiming: 91,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 88, keepingOvr: 90, temperament: 93, fitness: 86,
    }),
    makeIcon('GT', 'Gujarat Lions T20 Captain & Explosive Opener', {
        name: 'Aaron Finch', country: 'Australia', age: 36, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 89, batPower: 94, batTiming: 90,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 85, keepingOvr: 20, temperament: 91, fitness: 83,
    }),
    makeIcon('GT', 'Gujarat Lions Swing General & Powerplay Maestro', {
        name: 'Praveen Kumar', country: 'India', age: 35, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 50, batVsSpin: 46, batPower: 55, batTiming: 46,
        paceSpeed: 86, paceSwing: 97, paceDeath: 94, spinTurn: 20, spinControl: 20,
        fieldingOvr: 84, keepingOvr: 20, temperament: 92, fitness: 83,
    }),
    // ================= LSG =================
    makeIcon('LSG', 'LSG Franchise Mentor & Knuckleball Pace Icon', {
        name: 'Zaheer Khan', country: 'India', age: 38, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_FAST',
        batVsPace: 46, batVsSpin: 44, batPower: 48, batTiming: 46,
        paceSpeed: 91, paceSwing: 95, paceDeath: 92, spinTurn: 20, spinControl: 20,
        fieldingOvr: 82, keepingOvr: 20, temperament: 95, fitness: 83,
    }),
    makeIcon('LSG', 'UP Cricket Icon • 2008 Title Winner & Ace Fielder', {
        name: 'Mohammad Kaif', country: 'India', age: 37, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'MIDDLE_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 90, batVsSpin: 92, batPower: 84, batTiming: 94,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 98, keepingOvr: 20, temperament: 94, fitness: 89,
    }),
    makeIcon('LSG', '2× IPL Champion Opener & Rapid Stumper', {
        name: 'Parthiv Patel', country: 'India', age: 35, primaryRole: 'WICKETKEEPER',
        battingHand: 'LHB', battingOrderHint: 'OPENER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 92, batVsSpin: 91, batPower: 87, batTiming: 95,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 86, keepingOvr: 92, temperament: 93, fitness: 85,
    }),
    makeIcon('LSG', 'Purple Cap Leg-Spinner & T20 Wicket Machine', {
        name: 'Imran Tahir', country: 'South Africa', age: 42, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'LEG_SPIN',
        batVsPace: 28, batVsSpin: 26, batPower: 30, batTiming: 26,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 94, spinControl: 90,
        fieldingOvr: 84, keepingOvr: 20, temperament: 93, fitness: 86,
    }),
    // ================= KTK =================
    makeIcon('KTK', '2011 KTK Captain & Silk-Touch Chase Master', {
        name: 'Mahela Jayawardene', country: 'Sri Lanka', age: 37, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 91, batVsSpin: 93, batPower: 85, batTiming: 97,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 89, keepingOvr: 20, temperament: 95, fitness: 85,
    }),
    makeIcon('KTK', '2011 KTK Lead Spinner • Highest Career Wkts Legend', {
        name: 'Muttiah Muralitharan', country: 'Sri Lanka', age: 40, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 28, batVsSpin: 28, batPower: 34, batTiming: 28,
        paceSpeed: 18, paceSwing: 16, paceDeath: 16, spinTurn: 97, spinControl: 89,
        fieldingOvr: 82, keepingOvr: 20, temperament: 95, fitness: 83,
    }),
    makeIcon('KTK', '2011 KTK Vice-Captain & Wristy Master', {
        name: 'VVS Laxman', country: 'India', age: 37, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'NONE', bowlingStyle: 'NONE',
        batVsPace: 90, batVsSpin: 93, batPower: 83, batTiming: 97,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 20, spinControl: 20,
        fieldingOvr: 85, keepingOvr: 20, temperament: 95, fitness: 84,
    }),
    makeIcon('KTK', '2011 Kerala & KTK Local Pace Hero', {
        name: 'S Sreesanth', country: 'India', age: 37, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_FAST',
        batVsPace: 32, batVsSpin: 28, batPower: 38, batTiming: 30,
        paceSpeed: 93, paceSwing: 94, paceDeath: 89, spinTurn: 20, spinControl: 20,
        fieldingOvr: 82, keepingOvr: 20, temperament: 90, fitness: 85,
    }),
    // ================= RPS =================
    makeIcon('RPS', '2016 RPS Marquee • Match-Winning 100s Powerhouse', {
        name: 'Kevin Pietersen', country: 'England', age: 36, primaryRole: 'BATTER',
        battingHand: 'RHB', battingOrderHint: 'TOP_ORDER', bowlingCategory: 'SPIN', bowlingStyle: 'OFF_SPIN',
        batVsPace: 93, batVsSpin: 91, batPower: 94, batTiming: 91,
        paceSpeed: 18, paceSwing: 16, paceDeath: 15, spinTurn: 52, spinControl: 52,
        fieldingOvr: 88, keepingOvr: 20, temperament: 91, fitness: 85,
    }, 'Zero CSK/RR appearances'),
    makeIcon('RPS', '2016 RPS All-Rounder • New-Ball Swing & Lower-Order Power', {
        name: 'Irfan Pathan', country: 'India', age: 35, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'LHB', battingOrderHint: 'LOWER_ORDER',
        bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_FAST',
        batVsPace: 85, batVsSpin: 86, batPower: 86, batTiming: 86,
        paceSpeed: 88, paceSwing: 97, paceDeath: 91, spinTurn: 20, spinControl: 22,
        fieldingOvr: 87, keepingOvr: 20, temperament: 93, fitness: 85,
    }),
    makeIcon('RPS', '2016 RPS Power-Hitting Pace All-Rounder • Clutch Sixes & Seam', {
        name: 'Albie Morkel', country: 'South Africa', age: 36, primaryRole: 'ALL_ROUNDER',
        allRounderType: 'PACE_ALL_ROUNDER', battingHand: 'LHB', battingOrderHint: 'FINISHER',
        bowlingCategory: 'FAST', bowlingStyle: 'RIGHT_ARM_MEDIUM',
        batVsPace: 92, batVsSpin: 89, batPower: 97, batTiming: 88,
        paceSpeed: 89, paceSwing: 88, paceDeath: 89, spinTurn: 20, spinControl: 22,
        fieldingOvr: 88, keepingOvr: 20, temperament: 92, fitness: 85,
    }),
    makeIcon('RPS', '2016 RPS Left-Arm Swing Spearhead • Purple Cap Winner', {
        name: 'RP Singh', country: 'India', age: 35, primaryRole: 'BOWLER',
        battingHand: 'RHB', battingOrderHint: 'LOWER_ORDER', bowlingCategory: 'FAST', bowlingStyle: 'LEFT_ARM_FAST',
        batVsPace: 30, batVsSpin: 26, batPower: 34, batTiming: 28,
        paceSpeed: 91, paceSwing: 94, paceDeath: 91, spinTurn: 20, spinControl: 20,
        fieldingOvr: 81, keepingOvr: 20, temperament: 92, fitness: 85,
    }, 'Zero CSK/RR appearances'),
];
export const ALL_FRANCHISE_ICON_SEED_DEFINITIONS = [
    ...FRANCHISE_ICON_DEFINITIONS,
    ...WORLD_UNIQUE_ICON_DEFINITIONS,
];
export const ICON_LEGEND_PLAYERS = ALL_FRANCHISE_ICON_SEED_DEFINITIONS.map((d) => d.player);
const SEEDED_ICON_BY_SLUG = new Map(ICON_LEGEND_PLAYERS.map((p) => [p.slug, p]));
function aliasIcon(teamCode, eraNote, targetSlug, exclusiveNote) {
    const src = SEEDED_ICON_BY_SLUG.get(targetSlug);
    if (!src) {
        throw new Error(`Missing aliasIcon target slug: ${targetSlug}`);
    }
    return {
        teamCode,
        eraNote,
        exclusiveNote,
        player: src,
    };
}
/**
 * Per-franchise Icon rosters across ALL 8 leagues (48 IPL + 46 World League franchises).
 * Foreign league clubs borrow calibrated retired legends via `aliasIcon` without duplicating
 * `CricketPlayer` slugs in the database, and never include Indian Legends in foreign leagues.
 */
const WORLD_FRANCHISE_ICON_MAPPINGS = [
    // SA20
    aliasIcon('SEC', '2016 IPL & Eastern Cape T20 Pace Firebrand', 'dale-steyn'),
    aliasIcon('SEC', 'South African World-Class Top-Order Giant', 'jacques-kallis'),
    aliasIcon('PC', 'Centurion Titans & Proteas Mr. 360 Icon', 'ab-de-villiers'),
    aliasIcon('PC', 'Tshwane / Centurion Express Pace Giant', 'morne-morkel'),
    aliasIcon('PR', 'Cape / Paarl All-Phase Finish Master', 'jp-duminy'),
    aliasIcon('PR', 'Boland T20 Spin Magician', 'imran-tahir'),
    aliasIcon('JSK', 'Super Kings Title Death-Over King', 'dwayne-bravo'),
    aliasIcon('JSK', 'Highveld Power-Hitting Seam Legend', 'albie-morkel'),
    aliasIcon('JSK', 'Proteas Leg-Spin Crowd Favorite', 'imran-tahir'),
    aliasIcon('MICT', 'Cape Town All-Round Proteas Titan', 'jacques-kallis'),
    aliasIcon('MICT', 'MI Family Five-Time Yorker King', 'lasith-malinga'),
    aliasIcon('DSG', 'Durban / Proteas Pace Legend', 'dale-steyn'),
    // BBL
    aliasIcon('SCO', 'Perth Scorchers Title-Winning Thunderbolts', 'mitchell-johnson'),
    aliasIcon('SCO', 'WA / Scorchers Run-Scoring Hero', 'shaun-marsh'),
    aliasIcon('SCO', 'Perth Mr. Cricket Anchor Icon', 'michael-hussey'),
    aliasIcon('SIX', 'Sydney New-South-Wales Express Pace Icon', 'brett-lee'),
    aliasIcon('SIX', 'NSW / Sixers Champion Keeper-Opener', 'adam-gilchrist'),
    aliasIcon('SIX', 'Australian Spin Wizard', 'shane-warne'),
    aliasIcon('HEA', 'Brisbane / Queensland Six-Hitting Basher', 'brendon-mccullum'),
    aliasIcon('HEA', 'Queensland Title-Winning Opener', 'matthew-hayden'),
    aliasIcon('HEA', 'Brisbane Spin Strategist Captain', 'daniel-vettori'),
    aliasIcon('STR', 'Adelaide Swing & Pace General', 'shaun-pollock'),
    aliasIcon('STR', 'Adelaide Champion World-Cup Opener', 'adam-gilchrist'),
    aliasIcon('STR', 'Adelaide Spin Legend', 'shane-warne'),
    aliasIcon('HUR', 'Hobart / Australia Captaincy Icon', 'ricky-ponting'),
    aliasIcon('HUR', 'Hobart T20 Sixes Explosion', 'chris-gayle'),
    aliasIcon('HUR', 'Hurricanes Proteas Pace Weapon', 'dale-steyn'),
    aliasIcon('REN', 'Melbourne Renegades Title Captain', 'aaron-finch'),
    aliasIcon('REN', 'Melbourne BBL Champion Finisher', 'dwayne-bravo'),
    aliasIcon('REN', 'Melbourne Spin Legend', 'brad-hogg'),
    aliasIcon('STA', 'Melbourne Stars Inaugural Spin Captain', 'shane-warne'),
    aliasIcon('STA', 'Melbourne Stars Proteas Superstar', 'ab-de-villiers'),
    aliasIcon('THU', 'Sydney Thunder Title Captain & MVP', 'shane-watson'),
    aliasIcon('THU', 'Sydney Thunder Mr. Cricket Title Hero', 'michael-hussey'),
    // PSL
    aliasIcon('LQ', 'Lahore Qalandars Captain & Powerplay Blast', 'brendon-mccullum'),
    aliasIcon('LQ', 'Lahore Mr. 360 Fan Favorite', 'ab-de-villiers'),
    aliasIcon('KK', 'Karachi Kings Caribbean All-Round Boss', 'kieron-pollard'),
    aliasIcon('KK', 'Karachi Kings Sri Lankan Maestro', 'kumar-sangakkara'),
    aliasIcon('PZ', 'Peshawar Zalmi Two-Time T20WC Captain Icon', 'darren-sammy'),
    aliasIcon('MS', 'Multan Sultans Championship Spinner', 'imran-tahir'),
    aliasIcon('MS', 'Multan Sultans Caribbean Giant', 'chris-gayle'),
    aliasIcon('QG', 'Quetta Gladiators 2019 Title Hero & MVP', 'shane-watson'),
    aliasIcon('QG', 'Quetta Gladiators Marquee Blitzer', 'kevin-pietersen'),
    aliasIcon('QG', 'Quetta Proteas Wall', 'hashim-amla'),
    // CPL
    aliasIcon('TKR', '4× CPL Champion Franchise Captain & Leader', 'kieron-pollard'),
    aliasIcon('TKR', '4× CPL Title All-Rounder & DJ Champion', 'dwayne-bravo'),
    aliasIcon('GAW', 'Guyana Champion Spin Captain', 'imran-tahir'),
    aliasIcon('GAW', 'Guyana Caribbean Firepower', 'lendl-simmons'),
    aliasIcon('BR', 'Barbados 2014 Title Captain & Finisher', 'kieron-pollard'),
    aliasIcon('BR', 'Barbados Trident Spin All-Rounder', 'dwayne-bravo'),
    aliasIcon('BR', 'Barbados Mr. Cricket All-Phase Anchor', 'jacques-kallis'),
    aliasIcon('SKNP', 'St Kitts 2021 Champion All-Rounder', 'dwayne-bravo'),
    aliasIcon('SKNP', 'St Kitts 2021 CPL Champion Universe Boss', 'chris-gayle'),
    aliasIcon('SLK', 'Saint Lucia Captain & Two-Time WC Hero', 'darren-sammy'),
    aliasIcon('SLK', 'Saint Lucia South African Star', 'jp-duminy'),
    aliasIcon('ABF', 'Antigua & Caribbean T20 Pioneer', 'chris-gayle'),
    // ILT20
    aliasIcon('MIE', 'MI Emirates Champion Captain & Finisher', 'kieron-pollard'),
    aliasIcon('MIE', 'MI Family Death-Yorker Icon', 'lasith-malinga'),
    aliasIcon('MIE', 'MI Family Three-Format Champion', 'dwayne-bravo'),
    aliasIcon('DV', 'Desert Vipers Proteas Wall & Batting Icon', 'graeme-smith'),
    aliasIcon('DV', 'Desert Vipers Swing & Pace King', 'wasim-akram'),
    aliasIcon('DCAP', 'Dubai Capitals Caribbean Powerhouse', 'chris-gayle'),
    aliasIcon('DCAP', 'Dubai Capitals Proteas Finisher', 'ab-de-villiers'),
    aliasIcon('ADKR', 'Knight Riders Two-Time Champion Proteas Titan', 'jacques-kallis'),
    aliasIcon('ADKR', 'Knight Riders Express Pace Spearhead', 'brett-lee'),
    aliasIcon('GG', 'Gulf Giants Spin Wizard & Australian Star', 'shane-warne'),
    aliasIcon('GG', 'Gulf Giants Australian Champion Opener', 'aaron-finch'),
    aliasIcon('SW', 'Sharjah Historic T20 Legend', 'shahid-afridi'),
    aliasIcon('SW', 'Sharjah Sri Lankan Silk Maestro', 'mahela-jayawardene'),
    // The Hundred
    aliasIcon('OI', 'Surrey & Oval Legend • Switch-Hit Master', 'kevin-pietersen'),
    aliasIcon('OI', 'Surrey / South London Sri Lankan Legend', 'kumar-sangakkara'),
    aliasIcon('BPH', 'Birmingham Proteas 360 Star', 'ab-de-villiers'),
    aliasIcon('BPH', 'Warwickshire / Birmingham Spin General', 'daniel-vettori'),
    aliasIcon('LS', 'Lord\'s Icon • Inaugural Hundred Captain', 'shane-warne'),
    aliasIcon('MO', 'Lancashire Spin Legend', 'muttiah-muralitharan'),
    aliasIcon('MO', 'Old Trafford Pace Spearhead', 'wasim-akram'),
    aliasIcon('NSC', 'Yorkshire & Headingley Opener Titan', 'aaron-finch'),
    aliasIcon('NSC', 'Headingley Pakistani Express Pace Icon', 'waqar-younis'),
    aliasIcon('SB', 'Hampshire & Utilita Bowl Caribbean Boss', 'chris-gayle'),
    aliasIcon('SB', 'Southampton South African Strike Bowler', 'dale-steyn'),
    aliasIcon('SB', 'Hampshire World Cup Winner', 'michael-hussey'),
    aliasIcon('WF', 'Glamorgan / Cardiff Proteas Titan', 'jacques-kallis'),
    aliasIcon('WF', 'Cardiff Australian Pace Thunderbolt', 'brett-lee'),
    // MLC
    aliasIcon('MINY', '2023 MLC Championship Winning Captain', 'kieron-pollard'),
    aliasIcon('MINY', 'MI Family Yorker Icon', 'lasith-malinga'),
    aliasIcon('TSK', 'Super Kings Four-Time Death Specialist', 'dwayne-bravo'),
    aliasIcon('TSK', 'Texas Highveld Sixes Legend', 'albie-morkel'),
    aliasIcon('TSK', 'South African Spinner Titan', 'imran-tahir'),
    aliasIcon('LAKR', 'Knight Riders All-Phase Giant', 'jacques-kallis'),
    aliasIcon('LAKR', 'Universe Boss T20 Legend', 'chris-gayle'),
    aliasIcon('SFU', 'San Francisco Australian Championship Skipper', 'aaron-finch'),
    aliasIcon('SFU', 'Bay Area World-Cup Winner All-Rounder', 'shane-watson'),
    aliasIcon('WSH', 'Washington Freedom Inaugural Coach & Captain', 'ricky-ponting'),
    aliasIcon('WSH', 'Washington White-Ball Pace Legend', 'brett-lee'),
    aliasIcon('SOR', 'Seattle Proteas Protea Fire Legend', 'dale-steyn'),
    aliasIcon('SOR', 'Seattle Mr. 360 Blaster', 'ab-de-villiers'),
];
const ALL_ICON_ENTRIES_FOR_LOOKUP = [
    ...ALL_FRANCHISE_ICON_SEED_DEFINITIONS,
    ...WORLD_FRANCHISE_ICON_MAPPINGS,
];
export const ICON_LIST_BY_TEAM = new Map(Array.from(ALL_ICON_ENTRIES_FOR_LOOKUP.reduce((acc, item) => {
    const list = acc.get(item.teamCode) || [];
    if (!list.some((x) => x.player.slug === item.player.slug)) {
        list.push(item);
    }
    acc.set(item.teamCode, list);
    return acc;
}, new Map())));
export const ICON_DEFINITION_BY_SLUG = new Map(ALL_FRANCHISE_ICON_SEED_DEFINITIONS.map((d) => [d.player.slug, d]));
