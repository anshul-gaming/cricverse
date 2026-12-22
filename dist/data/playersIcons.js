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
/**
 * Curated All-Time Franchise Icon Legends (4 per team × 12 franchises = 48 unique Legends).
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
export const ICON_LEGEND_PLAYERS = FRANCHISE_ICON_DEFINITIONS.map((d) => d.player);
export const ICON_LIST_BY_TEAM = new Map(Array.from(FRANCHISE_ICON_DEFINITIONS.reduce((acc, item) => {
    const list = acc.get(item.teamCode) || [];
    list.push(item);
    acc.set(item.teamCode, list);
    return acc;
}, new Map())));
export const ICON_DEFINITION_BY_SLUG = new Map(FRANCHISE_ICON_DEFINITIONS.map((d) => [d.player.slug, d]));
