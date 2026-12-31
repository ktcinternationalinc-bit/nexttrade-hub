'use client';

// The rules of the new work grade in plain words. The numbers come from grade5-rules.js, so this text cannot say something else than the calculation.
import { WEIGHTS, OFFICIAL, SETTLING, QUALITY, UPDATES, WORDS, JOB, VISIT, MEETING, MEETINGS, STRIKE, EXTRA, FEW, FULL, PART, ABSENT, SHORT, ATT, BONUS, MOST, MOST_OFF, NORMAL, HOUR, SPREAD, WEEK, MONTH, GRACE, LEAST, KEEP, MARGIN, POINTS, DAY_SCORE } from '../lib/grade5-rules';
import { DUTIES, OLD_TICKETS, TITLES_UNTIL } from '../lib/grade5-jobs';
import { countedMinutes, lengthWords } from '../lib/calendar-rules';
import { clockTime } from '../lib/meeting-clock';
import { problemsStart, problemWords } from '../lib/work-quality';

const line='1px solid #303a46', sub='#c9d2dc';
const cell={padding:'6px 8px',borderBottom:line,textAlign:'left',verticalAlign:'top'};
const number={...cell,textAlign:'right',whiteSpace:'nowrap',fontVariantNumeric:'tabular-nums',fontWeight:700};
const when=d=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'});
const minus=n=>(n<0 ? '−' : '+')+Math.abs(n);
export const teamHours=clockTime(NORMAL.from_time)+' to '+clockTime(NORMAL.to_time)+' Egypt time';
const long=(type,customer)=>lengthWords(countedMinutes({event_type:type,customer_id:customer}));
const Table=({rows,long})=><table style={{width:'100%',maxWidth:620,borderCollapse:'collapse',margin:'6px 0 10px'}}><tbody>{rows.map(([a,b])=><tr key={a}><td style={cell}>{a}</td><td style={long ? {...number,whiteSpace:'normal',width:'55%'} : number}>{b}</td></tr>)}</tbody></table>;
const Part=({name,children})=><section><h5 style={{fontSize:15,fontWeight:750,margin:'14px 0 4px'}}>{name}</h5>{children}</section>;
const P=({children})=><p style={{margin:'0 0 6px',color:sub,maxWidth:760}}>{children}</p>;

export default function Rules5() {
  return <div>
    <P>The grade of a month is {WEIGHTS.quality}% Quality, {WEIGHTS.productivity}% Productivity and {WEIGHTS.attendance}% Attendance. It is counted out of 100 and shown out of 10. Missed days, jobs left undone and missing meetings come straight off.</P>
    <Table rows={WORDS.map(([from,word],i)=>[word,i===0 ? '10' : i===WORDS.length-1 ? 'under '+WORDS[i-1][0] : from===5 ? '5.0 to 5.9' : from+'.0 to '+(WORDS[i-1][0]-.1).toFixed(1)])}/>
    <Part name="Attendance">
      <P>A full day is {FULL.signed} hours signed in and {FULL.worked} of them active, 6 days a week, {FULL.signed*6} hours. The hours signed in give up to {ATT.signed} points, the active hours up to {ATT.active}, being on time {ATT.onTime}. Fewer hours give fewer points, evenly.</P>
      <P>A day at work ends 5 minutes after the last movement, or with the last meeting. Whoever leaves without signing out is signed out by the Hub 45 minutes later, and that waiting does not count. A sign-in that was only left open over night is no new day.</P>
      <P>Normal hours: {teamHours}, unless a super admin gave somebody other hours in the calendar. Everybody can read the hours there; only a super admin changes them. New hours count from the next day. Being on time means being there at the first of them and still 5 minutes later. What was worked before it on the same day is taken off the lateness, so whoever began early is not late for a pause. Whoever comes and leaves before the normal hours is late for what is missing to a full day. 5 minutes late cost nothing. After that the on-time points go down evenly and are gone at 1 hour and 5 minutes. Late is always better than not coming.</P>
      <P>Every active hour after {FULL.signed} hours at work ({PART.signed} on a day of {PART.signed} hours) gives {BONUS} points of that day, at most {MOST} hours a day. On a day off every hour counts as extra, up to {MOST_OFF}. Short days do not eat them up.</P>
      <P>Active work outside your normal hours, early, late or after midnight: +{BONUS} for the day per hour, at most {MOST}. An hour that is also above {FULL.signed} counts once. These hours count as far as the normal hours of that day were worked: a full day and 2 hours at night is a day with 2 extra hours, a day moved to other hours is an ordinary day. Only active time and checked-in meetings count, never being signed in alone. The normal hours count as at least {FULL.signed} hours long.</P>
      <P>Whoever checks in at a meeting, a visit or a call counts as signed in and active for its time, also away from the computer. Its time is the one set in the calendar or at the check-in. When nobody set one: {long('visit',1)} for a visit to a customer, {long('visit')} for another visit, {long('meeting')} for a meeting, {long('call')} for a call. One meeting counts once. Whoever checked in at somebody else’s meeting gets the time too. The points for planning and entering it stay with the person it belongs to.</P>
      <P>A missed day without an excuse takes {ABSENT} points straight off the month, every time. In the first {SETTLING} workdays of a month it takes more, because one day is a bigger part of the days so far; the number comes down to {ABSENT} as the month goes on. A day under {SHORT} hours counts partly as missed. Vacation, sick days and holidays leave the calculation. So does a workday on which the Hub recorded nobody of the whole company, until the owner says that it was a workday.</P>
      <P>Whoever works 7 days a month: {PART.signed} hours each day, at least one day in every full week. The 7 are for a whole month, vacation days make them fewer. A missing one weighs as much as its share of those 7 days. A week is judged when its Sunday is over. Days above the ones owed are extra, with their hours and their work.</P>
    </Part>
    <Part name="Productivity">
      <P>{FULL.points} points of work fill a day ({PART.points} for a day of {PART.signed} hours). At most {HOUR} points count in any 60 minutes, and {SPREAD*100}% of the day depend on work in {FULL.hours} different hours. The same action on the same order, bill or customer counts once a day.</P>
      <P>Work on a Sunday or another day off is extra. It only adds, and nobody owes it.</P>
      <Table rows={[['Creating an order',minus(POINTS.order_created)],['Answering a deposit',minus(POINTS.deposit)],['Checking a bill',minus(POINTS.bill_validated)],['Creating an invoice',minus(POINTS.invoice_created)],['Moving an order to its next stage',minus(POINTS.order_status)],['A small change',minus(POINTS.invoice_update)]]}/>
    </Part>
    <Part name="Quality">
      <P>Own jobs done in time {QUALITY.jobs}%, tickets {QUALITY.tickets}%, messages and alerts {QUALITY.answers}%, work done right {QUALITY.correct}%. Every responsibility has its own score. Work done right is the part of the checked work that was right. With fewer than {FEW} checks it weighs less: one check a fifth. Quality is never more than {MARGIN} above Productivity: whoever does very little cannot have a high Quality. Fewer than {FEW} checked jobs, tickets, messages and checks together are too little for a grade: the number is shown without a word and without a place.</P>
      <P>Whoever answers for customers in sales owes {UPDATES.day} customer updates every workday, from {when(UPDATES.from)}. Each one gives {100/UPDATES.day} points of 100, a day without one is 0. They are {UPDATES.share}% of that person’s Quality, and the four parts above share the other {100-UPDATES.share}%. One customer counts once a day. An update says in a few words, {UPDATES.words} letters or more, what came out of a call, a visit, a meeting or a message, and is written on the same day. The form for a note asks what happened: spoke with the customer, sent something, no answer, or only a plan. “Only a plan” is no update. A plan for later, a changed phone number or a new customer without a word is no update. Sundays, vacation, excused and missed days are left out: a missed day has its own minus.</P>
      <Table rows={[['Done in time',minus(JOB.on)],['Up to a day late',minus(JOB.day)],['Up to a week late',minus(JOB.week)],['Up to 30 days late',minus(JOB.month)],['Later than that',minus(JOB.old)],['An order stage that was skipped',minus(JOB.skipped)],['A visit, meeting or call entered on a later day',minus(VISIT.late)],['Never entered',minus(VISIT.never)]]}/>
      <P>An order stage that is late starts at {minus(JOB.week)}. An order inside Canada (“Canada domestic inland order” in the Warehouse) has only two steps, Shipped and Closed: nothing is taken off for a deposit, a quote or a stage it does not have. Messages and alerts: 100 when answered within 1 hour of work time, then evenly down to 0 after a full workday. A message nobody opened for a full workday costs {STRIKE.unopened} points of that day, an opened one without an answer {STRIKE.unanswered}, and again every further workday. A problem the owner has to write about costs {STRIKE.problem} on its first day. All problems of one day together never take more than {STRIKE.day} points of it.</P>
      <P>Problems count from {when(problemsStart)}, for everybody. A problem can have several people who are responsible. Each of them loses the full points, from the time that person was added. {problemWords} It counts as solved when the one who wrote about it confirms it, or when the Hub sees it. The manager of these people loses a quarter of it, once for the problem and not once per person.</P>
      <P>The alert that an order inside Canada needs an invoice is answered when the invoice is made, also when nobody opened the alert. The time until then counts, as for every alert. When it was opened first, that time counts.</P>
      <P>A ticket that was due before {when(OLD_TICKETS.before)} gets the date {when(OLD_TICKETS.due)} here and counts from then. A ticket about a disputed bill does not count until the dispute is settled. The tickets themselves stay as they are.</P>
      <P>Extra credit, never a minus: the daily log {minus(EXTRA.log)}, something planned before its day {minus(EXTRA.planned)}, jobs finished in the first half of their time up to {minus(EXTRA.fast)}.</P>
    </Part>
    <Part name="Jobs left undone">
      <P>Every Saturday evening the open late jobs are counted. {WEEK} points a week and {MONTH} a month is the most anybody can lose, the same for everybody. It is divided over the person’s responsibilities and the part of the jobs that was left. The weeks add up. A week belongs to the month of its Saturday, also the days before the 1st. What can never be done any more, like a skipped stage or a day without a customer update, counts once, against the jobs of its own week. For the first {GRACE} days after its deadline a job only shows a warning. Fewer than {LEAST} jobs count as {LEAST}. A job of one day, like a call or the customer updates, counts only in part when somebody was there for less than {SHORT} hours.</P>
    </Part>
    <Part name="Meetings and visits">
      <P>Whoever answers for meetings needs {MEETINGS} a week. Straight on or off the grade:</P>
      <Table rows={[['Planned before and entered that day',minus(MEETING.on)],['Not planned, entered that day',minus(MEETING.today)],['Planned before, entered on a later day',minus(MEETING.late)],['Added after its day, with the customer and what came of it',minus(MEETING.added)],['Missing, or added after its day without them',minus(MEETING.missing)]]}/>
      <P>The points are for the person the meeting belongs to: the own check-in, an own note of that day, or “It took place” pressed by that person.</P>
      <P>The first official week begins on {when(OFFICIAL)}: for the two workdays up to January 2 one meeting is needed, and nothing from December counts.</P>
      <P>A follow-up with a customer counts here when it was a meeting. Before {when(TITLES_UNTIL)} its title says what it was, from then on what the person chose.</P>
    </Part>
    <Part name="Limits of every job"><Table long rows={Object.entries(DUTIES).filter(([k])=>!['calls','bills_second'].includes(k)).map(([,d])=>[d.name,d.limit])}/>
      <P>Many bills of one vendor that were entered on one day can get a later date, the same for all of them.</P></Part>
    <Part name="Fairness">
      <P>Everything counts up to the end of the last day that is over: hours, jobs, messages, mistakes and scores. What happens today counts when the day is over. In the first {SETTLING} workdays of a month the numbers still move a lot, so nobody has a place.</P>
      <P>The owner can score a single day from 0 to 10, always with a reason the person reads. No score, 6 or 7 changes nothing. 10 helps exactly as much as 0 hurts ({minus(DAY_SCORE[10])} and {minus(DAY_SCORE[0])} points of that day). For the days of December 2026, the practice month, 5 is the middle. A day always weighs the same: it is divided by all workdays of the month, also when the month has just begun.</P>
      <P>“This is not right” is on every line until the month is closed on the 7th of the next one. The owner answers, and the answer stays there to read. “Waiting for somebody else” stops the clock of a job, once, also when two of them run at the same time. When the Warehouse, the messages or the saved hours cannot be read, no grade is final, nobody has a place and the month stays open until they can.</P>
      <P>{KEEP*100}% of what was earned always stays. A manager’s grade is 80% the own work and 20% the average of the team. As long as one grade of the team is not final or cannot be worked out yet, the own work stands alone. Somebody who was off for the whole time is left out of the average.</P>
    </Part>
  </div>;
}
