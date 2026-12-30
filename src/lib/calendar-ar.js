// v55.83-ALV — the words of the calendar in simple Egyptian Arabic (Max 28 Dec 2026, calendar step 4). The calendar is written in English; a
// finished English sentence comes in here and its Arabic goes out (CalendarSay.jsx). Numbers stay 1 2 3, and every time keeps both clocks by name.
// Only a whole sentence, or a whole part of one between · or commas, is translated: a name or a title that a person typed is in no list and stays as
// it is. What is missing here stays English on the screen; test-calendar-links.cjs looks for that.
// Pure: no browser, no database. SWC-safe: var + string concatenation only.

var DAY = { sun: 'الأحد', mon: 'الاتنين', tue: 'التلات', wed: 'الأربع', thu: 'الخميس', fri: 'الجمعة', sat: 'السبت' };
var MONTH = { jan: 'يناير', feb: 'فبراير', mar: 'مارس', apr: 'أبريل', may: 'مايو', jun: 'يونيو', jul: 'يوليو', aug: 'أغسطس', sep: 'سبتمبر', oct: 'أكتوبر', nov: 'نوفمبر', dec: 'ديسمبر' };
var ZONE = { 'new york': 'نيويورك', cairo: 'القاهرة', ny: 'نيويورك' };
function day(s) { return DAY[s.slice(0, 3).toLowerCase()]; }
function month(s) { return MONTH[s.slice(0, 3).toLowerCase()]; }
function zone(s) { return ZONE[s.toLowerCase()]; }
function clock(s) { return s.replace(/\s*(AM|PM)$/i, function (m, x) { return ' ' + (x.toUpperCase() === 'AM' ? 'ص' : 'م'); }); }
// "3 days" in Arabic: one, two, a few (3 to 10), many
function count(n, one, two, few, many) { var x = Number(n); return x === 1 ? one : x === 2 ? two : x >= 3 && x <= 10 ? x + ' ' + few : x + ' ' + many; }
export function peopleAr(n) { return count(n, 'شخص واحد', 'شخصين', 'أشخاص', 'شخص'); }
export function entriesAr(n) { return Number(n) === 0 ? 'مفيش مواعيد' : count(n, 'ميعاد واحد', 'ميعادين', 'مواعيد', 'ميعاد'); }
function daysAr(n) { return count(n, 'يوم واحد', 'يومين', 'أيام', 'يوم'); }
function minutesAr(n) { return count(n, 'دقيقة', 'دقيقتين', 'دقايق', 'دقيقة'); }
function hoursAr(n) { return count(n, 'ساعة', 'ساعتين', 'ساعات', 'ساعة'); }

export var EXACT = {
  // the kinds and the short words
  Meeting: 'اجتماع', Visit: 'زيارة', Call: 'مكالمة', Task: 'مهمة', Reminder: 'تذكير', Deadline: 'ميعاد نهائي', Entry: 'ميعاد', entry: 'ميعاد', meeting: 'اجتماع', visit: 'زيارة', call: 'مكالمة', task: 'مهمة', reminder: 'تذكير', deadline: 'ميعاد نهائي',
  You: 'إنت', you: 'إنت', Me: 'أنا', Somebody: 'حد', somebody: 'حد', Someone: 'حد', someone: 'حد', Everybody: 'الكل', Person: 'شخص', People: 'الناس', Yes: 'أيوه', No: 'لأ', None: 'مفيش', On: 'شغال', Off: 'مقفول',
  Save: 'احفظ', 'Saving…': 'بيتحفظ…', 'Sending…': 'بيتبعت…', 'Loading…': 'بيتحمل…', Back: 'رجوع', 'Close ✕': 'اقفل ✕', Close: 'اقفل', Send: 'ابعت', Change: 'عدّل', Copy: 'انسخ', '←': '→', '→': '←', '← Before': '→ اللي قبله', 'After →': 'اللي بعده ←',
  Today: 'النهارده', Tomorrow: 'بكرة', Now: 'دلوقتي', Earlier: 'قبل كده', Later: 'بعد كده', Before: 'قبلها', Next: 'اللي جاي', New: 'جديد', '+ New': '+ جديد', Search: 'دوّر', Day: 'اليوم', Week: 'أسبوع', Month: 'شهر', List: 'قايمة', Time: 'الساعة', Title: 'العنوان', Text: 'الكلام', Place: 'المكان', Link: 'رابط', Repeat: 'بيتكرر', Repeats: 'بيتكرر', Customer: 'العميل', Kind: 'النوع', Where: 'المكان', From: 'من', To: 'لحد', Until: 'لحد', Join: 'ادخل', Ticket: 'تذكرة', Language: 'اللغة', repeats: 'بيتكرر',
  Calendar: 'التقويم', 'Who is free': 'مين فاضي', 'Hours and days off': 'مواعيد الشغل والأجازات', 'Customer visits': 'زيارات العملاء', 'My calendar': 'تقويمي', 'Orders, phone, language': 'الأوردرات والتليفون واللغة', 'Look at the calendar of one person': 'شوف تقويم شخص واحد', 'Back to mine': 'ارجع لتقويمي', 'The language of the calendar': 'لغة التقويم',
  'whole day': 'اليوم كله', 'Whole day': 'اليوم كله', 'All day': 'اليوم كله', 'all day': 'اليوم كله', 'Day off': 'أجازة', CLASH: 'تعارض', Clash: 'تعارض', clash: 'تعارض', postponed: 'متأجل', Postponed: 'متأجل', 'Called off': 'اتلغى', Done: 'خلص', '✓ Done': '✓ خلص', 'Did not take place': 'محصلش', 'Say yes or no': 'قول أيوه أو لأ', 'Another time is asked for': 'حد طالب ميعاد تاني',
  'both offices at work': 'المكتبين شغالين', 'Open it': 'افتحه', 'Open the ticket': 'افتح التذكرة', 'Open the order': 'افتح الأوردر', 'Open the shipment': 'افتح الشحنة', 'from the ticket': 'من التذكرة', 'The rest of the day': 'باقي اليوم', 'Show the next 30 days': 'اعرض الـ30 يوم اللي بعدهم', 'Search the calendar': 'دوّر في التقويم', 'Read as Cairo time: nobody said the clock.': 'محسوب بتوقيت القاهرة: محدش قال التوقيت.',
  'Nothing in the calendar': 'مفيش حاجة في التقويم', 'Needs a new day': 'محتاج ميعاد جديد', 'Give it a new day': 'اديله يوم جديد', Postpone: 'أجّل', 'Add a note': 'اكتب ملاحظة', '✓ I am here': '✓ أنا هنا', '✓ Check in': '✓ سجل حضورك', 'you have': 'عندك',
  'Nothing was found here. Press Everybody to look in all calendars.': 'ملقيناش حاجة هنا. دوس على الكل عشان ندور في كل التقاويم.', 'Nothing was found.': 'ملقيناش حاجة.', 'The first 100 are shown. Type more words.': 'دول أول 100. اكتب كلام أكتر.',
  'Title, text, place, customer or person · دوّر': 'العنوان أو الكلام أو المكان أو العميل أو الشخص', 'Why (you can leave it empty) · السبب': 'السبب (ممكن تسيبه فاضي)', 'A few words (you can leave it empty) · كلمتين': 'كلمتين (ممكن تسيبها فاضية)', 'Why (only if you want) · السبب': 'السبب (لو حابب)', 'call Dana tomorrow 3pm · اجتماع بكرة الساعة 3 العصر': 'اجتماع بكرة الساعة 3 العصر',
  // orders
  US: 'أمريكا', Egypt: 'مصر', Loading: 'تحميل', Arrival: 'وصول', Expected: 'متوقع يوصل', 'US order': 'أوردر أمريكا', 'Egypt shipment': 'شحنة مصر', 'US orders': 'أوردرات أمريكا', 'Egypt shipments': 'شحنات مصر', 'It is loaded that day': 'بيتحمل اليوم ده', 'It was loaded': 'اتحمل', 'It arrives that day': 'بيوصل اليوم ده', 'It is expected that day': 'متوقع يوصل اليوم ده', 'It arrived': 'وصل', 'The days of orders': 'أيام الأوردرات',
  'Only you see them in your calendar, and they ring nobody. Press one and the order opens.': 'إنت بس اللي بتشوفهم في تقويمك، ومش بيرنوا على حد. دوس على واحد يفتحلك الأوردر.', 'The day an order is loaded and the day it arrives, from the Order Monitor. The Hub reads the warehouse again every few hours.': 'اليوم اللي الأوردر بيتحمل فيه واليوم اللي بيوصل فيه، من شاشة الأوردرات. الـHub بيقرا المخزن تاني كل كام ساعة.', 'The day a shipment arrives or is expected, from Inbound Shipments in Inventory.': 'اليوم اللي الشحنة بتوصل فيه أو متوقعة فيه، من الشحنات الواردة في المخزن.',
  'They could not be read now. The Hub tries again in a few minutes.': 'مقدرناش نقراهم دلوقتي. الـHub هيجرب تاني بعد كام دقيقة.', 'The days of the US orders could not be read now.': 'مقدرناش نقرا أيام أوردرات أمريكا دلوقتي.', 'The days of the Egypt shipments could not be read now.': 'مقدرناش نقرا أيام شحنات مصر دلوقتي.',
  // the link
  'In the calendar of your phone': 'في التقويم بتاع تليفونك', 'With a link of your own, your entries also stand in the calendar of your phone. There you can only look at them; you change them here.': 'بلينك خاص بيك، مواعيدك هتظهر كمان في التقويم بتاع تليفونك. هناك تقدر تشوفها بس، والتعديل من هنا.',
  'Whoever has the link can read the titles and the times of your entries, without a password. Do not send it to anybody.': 'أي حد معاه اللينك يقدر يقرا عناوين مواعيدك وساعاتها من غير كلمة سر. ماتبعتوش لحد.', 'Nothing has read it yet.': 'لسه محدش قراه.', 'This is your link. It is shown only now.': 'ده اللينك بتاعك. بيظهر دلوقتي بس.', 'Your link': 'اللينك بتاعك', 'It is copied.': 'اتنسخ.', 'Press the link above, hold it and choose Copy.': 'دوس على اللينك اللي فوق وفضل دايس واختار نسخ.',
  'Press Copy above, on the iPhone itself.': 'دوس على انسخ اللي فوق، من على الآيفون نفسه.', 'Open the Calendar app and press Calendars at the bottom.': 'افتح تطبيق التقويم ودوس على التقاويم تحت (Calendars).', 'Press Add Calendar, then Add Subscription Calendar.': 'دوس على إضافة تقويم (Add Calendar) وبعدين إضافة تقويم اشتراك (Add Subscription Calendar).', 'Paste the link and press Subscribe.': 'الصق اللينك ودوس على اشتراك (Subscribe).',
  'This part needs a computer: the calendar app on the phone cannot take a link.': 'الجزء ده محتاج كمبيوتر: تطبيق التقويم على التليفون مش بياخد لينك.', 'Make the link there, press Copy and open calendar.google.com with the Google account of your phone.': 'اعمل اللينك من هناك، دوس على انسخ وافتح calendar.google.com بنفس حساب جوجل اللي على تليفونك.', 'On the left, beside Other calendars, press + and then From URL.': 'على الجنب، جنب تقاويم أخرى (Other calendars)، دوس على + وبعدين من عنوان (From URL).', 'Paste the link and press Add calendar. It then stands in the Google Calendar app on your phone too.': 'الصق اللينك ودوس على إضافة تقويم (Add calendar). بعدها هيظهر كمان في تطبيق تقويم جوجل على تليفونك.',
  'The phone reads it again by itself: an iPhone about every hour, Google often only a few times a day. What is very new stands in the Hub first. A meeting that you also took from an e-mail stands there twice.': 'التليفون بيقراه تاني لوحده: الآيفون كل ساعة تقريبا، وجوجل غالبا كام مرة بس في اليوم. الجديد بيظهر في الـHub الأول. والاجتماع اللي خدته كمان من الإيميل هيظهر مرتين.',
  'The old link stops at once. Your phone needs the new one.': 'اللينك القديم بيقف على طول. وتليفونك هيحتاج الجديد.', 'The link stops at once. Your entries stay in the Hub.': 'اللينك بيقف على طول. ومواعيدك فاضلة في الـHub.', 'Yes, a new link': 'أيوه، لينك جديد', 'Yes, switch it off': 'أيوه، اقفله', 'Make a new link': 'اعمل لينك جديد', 'Switch it off': 'اقفله', 'Make my link': 'اعمل اللينك بتاعي', 'The link itself is not kept in the Hub. If you lost it, make a new one.': 'اللينك نفسه مش محفوظ في الـHub. لو ضاع منك اعمل واحد جديد.',
  // a new entry
  'New entry in one line': 'ميعاد جديد في سطر واحد', 'New calendar entry': 'ميعاد جديد في التقويم', 'Fill in a form': 'املا خانات', 'Fill in a form instead': 'املا خانات بدل كده', 'No title yet': 'لسه مفيش عنوان', 'No day yet': 'لسه مفيش يوم', 'no time yet': 'لسه مفيش ساعة', 'Another day': 'يوم تاني', 'The time': 'الساعة', 'Choose somebody': 'اختار حد', 'One question left': 'فاضل سؤال واحد', 'Day and time': 'اليوم والساعة', 'Who is on it': 'مين معاك', 'press a name': 'دوس على الاسم', 'press the names': 'دوس على الأسماء', 'Nobody chosen: it is for you.': 'مفيش حد متاختار: الميعاد ليك.', 'Link to join': 'رابط الدخول', 'Last day': 'آخر يوم', 'Empty: it goes on until somebody stops it.': 'فاضية: هيفضل شغال لحد ما حد يوقفه.', 'What it is about': 'الموضوع', 'Keep it in the title': 'سيبه في العنوان', 'None of them': 'ولا واحد فيهم',
  'Write it in English or Arabic, for example “call Dana tomorrow 3pm” or .': 'اكتبها بالعربي أو بالإنجليزي، مثلا «مكالمة بكرة الساعة 3 العصر».', 'Two days of the week are two entries. Make them one after the other.': 'يومين في الأسبوع يعني ميعادين. اعملهم واحد ورا التاني.', 'How long it takes cannot be saved yet.': 'المدة لسه مش بتتحفظ.', 'You are free': 'إنت فاضي', 'All are free': 'كلهم فاضيين',
  'Does not repeat': 'مش بيتكرر', 'does not repeat': 'مش بيتكرر', 'Every day': 'كل يوم', 'Every week': 'كل أسبوع', 'Every 2 weeks': 'كل أسبوعين', 'Every month': 'كل شهر', 'every day': 'كل يوم', 'every week': 'كل أسبوع', 'every 2 weeks': 'كل أسبوعين', 'every month': 'كل شهر', 'Every … days': 'كل كام يوم', 'Every … weeks': 'كل كام أسبوع', 'Every … times 2 weeks': 'كل كام مرة أسبوعين', 'Every … months': 'كل كام شهر', 'No more after this day': 'يقف بعد اليوم ده',
  'Everybody on it gets an alert 15 minutes before.': 'كل اللي فيه هييجيلهم تنبيه قبلها بـ15 دقيقة.', 'It rings 15 minutes before, and again at its time.': 'بيرن قبلها بـ15 دقيقة، وتاني في ميعاده.',
  // how long, and who is free
  'How long': 'المدة', 'Not said': 'محدش قال', 'Choose the time first.': 'اختار الساعة الأول.', Free: 'فاضي', 'May be busy': 'يمكن مشغول', 'Not at work': 'مش وقت شغله', 'Are they free?': 'فاضيين؟', 'See free hours': 'شوف الأوقات الفاضية', 'Take this time': 'خد الميعاد ده', 'Close the free hours': 'اقفل الأوقات الفاضية', 'There is no time in the next three weeks when all of them are free.': 'مفيش وقت في الـ3 أسابيع الجايين كلهم فاضيين فيه.', 'Sunday is the free day.': 'الأحد هو يوم الأجازة.', 'First time everybody is free': 'أول وقت الكل فاضي فيه', 'First time you are free': 'أول وقت إنت فاضي فيه',
  'For how long': 'لمدة قد إيه', 'Choose who should be free.': 'اختار مين المفروض يكون فاضي.', 'What each one has that day': 'كل واحد عنده إيه في اليوم ده', 'The free day of that week': 'يوم أجازة الأسبوع ده', 'no end was given': 'محدش قال هيخلص إمتى',
  // hours and days off
  Name: 'الاسم', 'Only a super admin can change them.': 'السوبر أدمن بس اللي يقدر يغيرها.', 'Press a name to change the hours. Only a super admin can.': 'دوس على اسم عشان تغير مواعيده. السوبر أدمن بس اللي يقدر.', 'Change the hours of': 'غيّر مواعيد', 'Nobody is in the list yet.': 'لسه مفيش حد في القايمة.', 'Back to the hours of the team': 'رجّع مواعيد الفريق', 'The hours of the team count again.': 'رجعت مواعيد الفريق.', 'Whoever it is about is told. Hours you save here also count in “Who is free”.': 'اللي المواعيد بتاعته بيوصله تنبيه. والمواعيد اللي بتحفظها هنا بتتحسب كمان في «مين فاضي».',
  'For whom': 'لمين', 'The free day of the week comes from Attendance. If none is marked there, it is Sunday.': 'يوم أجازة الأسبوع بييجي من شاشة الحضور. ولو مفيش يوم متعلم هناك يبقى الأحد.', 'Save the hours': 'احفظ المواعيد', 'Take them out': 'شيلها', 'Days off': 'الأجازات', 'No days off to come.': 'مفيش أجازات جاية.', 'Take back': 'الغيها', 'First day': 'أول يوم', 'empty: one day': 'فاضية: يوم واحد', 'Save the days off': 'احفظ الأجازة', 'Ask for these days off': 'اطلب الأيام دي أجازة',
  'Nothing is moved by itself.': 'مفيش حاجة بتتنقل لوحدها.', 'Everybody sees them here. They are the vacation of Attendance, so nobody loses points for these days.': 'الكل بيشوفها هنا. دي نفس أجازة شاشة الحضور، فمحدش بيخسر نقط في الأيام دي.', 'The Hub does not know who decides about it. Please tell your manager.': 'الـHub مش عارف مين اللي بيقرر في ده. قول لمديرك.',
  'The working hours are saved.': 'مواعيد الشغل اتحفظت.', 'The working hours are taken out.': 'مواعيد الشغل اتشالت.', 'These are workdays again, from today on.': 'رجعوا أيام شغل، من النهارده.', 'These are workdays again.': 'رجعوا أيام شغل.', 'The days off are saved.': 'الأجازة اتحفظت.', 'Nothing to change: it is so already.': 'مفيش حاجة تتغير: هي كده فعلا.', 'It is a day off when it stands in the list above.': 'هتبقى أجازة لما تظهر في القايمة اللي فوق.', 'Please tell them.': 'قولهم إنت.',
  'It could not be sent. Please try again.': 'مقدرناش نبعته. جرب تاني.', 'It could not be sent. Please check your connection and try again.': 'مقدرناش نبعته. بص على النت وجرب تاني.',
  // the box of an entry
  'Calendar entry': 'ميعاد في التقويم', 'Which days': 'أنهي أيام', 'Only this day': 'اليوم ده بس', 'This one and all that come after it': 'ده وكل اللي بعده', 'This one and all after it': 'ده وكل اللي بعده', 'and all that come after it': 'وكل اللي بعده', 'Put it back': 'رجّعه', 'Call it off?': 'تلغيه؟', Why: 'ليه', 'Why?': 'ليه؟', 'Why not?': 'ليه لأ؟', 'Yes, call it off': 'أيوه، الغيه', 'Call it off': 'الغيه', 'It stays in the calendar, crossed out, and you can put it back.': 'هيفضل في التقويم مشطوب، وتقدر ترجعه.', 'The follow-up stays open on the customer.': 'المتابعة هتفضل مفتوحة عند العميل.', 'Move it to which day?': 'تنقله لأنهي يوم؟', 'Move it': 'انقله', 'No new day yet': 'لسه مفيش يوم جديد',
  'Until now it was read as Cairo time: the person who made it has not said on which clock it is.': 'لحد دلوقتي محسوب بتوقيت القاهرة: اللي عمله لسه مقالش بتوقيت إيه.', 'How it repeats can only change for this one and all that come after it.': 'التكرار بيتغير بس لليوم ده وكل اللي بعده.', 'This day is over. To change all that come, open the next one.': 'اليوم ده عدّى. عشان تغير اللي جاي كله افتح اللي بعده.', 'A manager can change it.': 'المدير يقدر يغيره.', 'no new day yet': 'لسه مفيش يوم جديد', 'Cannot come': 'مش جايين', 'cannot come': 'مش جاي', 'Who changed what': 'مين غيّر إيه', 'This could not be read. Please try again later.': 'مقدرناش نقرا ده. جرب بعدين.', 'Nothing was changed since it was made.': 'مفيش حاجة اتغيرت من ساعة ما اتعمل.',
  'Which clock is this time on?': 'الميعاد ده بتوقيت إيه؟', 'Nobody said it. Until you do, the Hub reads it as Cairo time.': 'محدش قال. لحد ما تقول، الـHub بيحسبه بتوقيت القاهرة.', 'One answer counts for all days to come.': 'رد واحد لكل الأيام الجاية.', 'On which clock': 'بتوقيت إيه', 'This is New York time': 'ده بتوقيت نيويورك', 'This is Cairo time': 'ده بتوقيت القاهرة', 'if this is Cairo time': 'لو ده بتوقيت القاهرة', 'New York time': 'توقيت نيويورك', 'Cairo time': 'توقيت القاهرة',
  'Write it without saving': 'اكتبها من غير حفظ', 'You changed something here and did not save it. Save it first, or press again to write without saving.': 'غيّرت حاجة هنا ومحفظتهاش. احفظ الأول، أو دوس تاني عشان تكتب من غير حفظ.',
  'Made from a message': 'معمول من رسالة', 'Open the message': 'افتح الرسالة', 'It comes when you close this.': 'هييجي لما تقفل ده.', 'They come when you close this.': 'هييجوا لما تقفل ده.',
  // answers and results
  'Can you come?': 'هتيجي؟', 'Your answer': 'ردك', '✓ You said yes.': '✓ قلت أيوه.', 'You said no.': 'قلت لأ.', 'You said you cannot come.': 'قلت إنك مش هتقدر تيجي.', 'I can come after all': 'هقدر آجي', 'I cannot come': 'مش هقدر آجي', 'You cannot come': 'مش هتقدر تيجي', 'Say I cannot come': 'قول إني مش هقدر آجي', 'Other time': 'ميعاد تاني', 'No for which days?': 'لأ لأنهي أيام؟', 'Which time is good for you?': 'أنهي ميعاد يناسبك؟', 'A few words': 'كلمتين', 'Ask for this time': 'اطلب الميعاد ده', 'It repeats. Yes is for this one and all that come after it.': 'ده بيتكرر. أيوه يعني ده وكل اللي بعده.', 'Send why': 'ابعت السبب', 'Move it to this time': 'انقله للميعاد ده', 'Keep it': 'سيبه زي ما هو', 'Asks for another time': 'طالب ميعاد تاني', 'Said yes': 'قالوا أيوه', Coming: 'جايين', 'Did not answer': 'مردوش', 'No answer yet': 'لسه مردوش', '✓ was here': '✓ كان هنا',
  'Did it take place?': 'حصل؟', 'They did not come': 'ماجوش', 'We could not go': 'ماقدرناش نروح', 'No time for it': 'مكانش فيه وقت', 'Not needed any more': 'مبقاش له لزوم', 'Another reason': 'سبب تاني', Held: 'حصل', 'Not held': 'محصلش', Moved: 'اتنقل', 'Saved: it did not take place.': 'اتحفظ: محصلش.', 'Saved: it took place.': 'اتحفظ: حصل.', 'You are coming': 'إنت جاي', 'You are not coming': 'إنت مش جاي', 'You asked for another time': 'طلبت ميعاد تاني', 'It is moved': 'اتنقل', 'It stays at its time': 'فاضل في ميعاده', 'It is on again': 'رجع تاني', 'It is called off': 'اتلغى', 'It is postponed': 'اتأجل', Saved: 'اتحفظ', 'The note is saved': 'الملاحظة اتحفظت',
  // notes
  Notes: 'الملاحظات', notes: 'ملاحظات', Note: 'ملاحظة', Action: 'مطلوب', Decision: 'قرار', 'Copy all': 'انسخ الكل', 'Was there': 'كان هناك', 'Checked in': 'سجل حضوره', 'I left': 'أنا مشيت', 'Nothing is written down yet.': 'لسه مفيش حاجة مكتوبة.', changed: 'اتعدلت', 'Change the note': 'عدّل الملاحظة', 'Make the ticket': 'اعمل التذكرة', 'The ticket is being made…': 'التذكرة بتتعمل…', 'Make a ticket': 'اعمل تذكرة', 'Open again': 'افتحها تاني', 'Take out': 'شيلها', 'What kind of note': 'نوع الملاحظة', 'New note': 'ملاحظة جديدة', 'What has to be done': 'المطلوب يتعمل إيه', 'What was decided': 'اتفقتوا على إيه', 'Write a note': 'اكتب ملاحظة', 'Nobody: only write it down': 'محدش: اكتبها بس', 'How long is it, in minutes?': 'مدته كام دقيقة؟', 'Save and make the ticket': 'احفظ واعمل التذكرة', 'Save the note': 'احفظ الملاحظة', '✓ I am here and save the note': '✓ أنا هنا واحفظ الملاحظة', '✓ Check in and save the note': '✓ سجل حضورك واحفظ الملاحظة', 'Everybody in the calendar can read the notes. Whoever is on it is told.': 'كل اللي في التقويم يقدروا يقروا الملاحظات. واللي في الميعاد بيوصلهم خبر.', 'This note was taken out.': 'الملاحظة دي اتشالت.',
  'Who does it': 'مين يعملها', 'Choose the person': 'اختار الشخص', 'Not on this entry': 'مش في الميعاد ده', 'Until when': 'لحد إمتى', 'In a week': 'بعد أسبوع', 'Other day': 'يوم تاني', 'Open ticket': 'افتح التذكرة', Resolved: 'اتحلت', Closed: 'اتقفلت', Deleted: 'اتمسحت', Open: 'مفتوحة', 'In Progress': 'شغالين عليها', 'The ticket was deleted.': 'التذكرة اتمسحت.', 'It does not show to everybody.': 'مش بتظهر للكل.', 'For nobody yet': 'لسه مش لحد', 'For you': 'ليك', 'Your meeting check-in is saved.': 'حضورك في الاجتماع اتسجل.', 'Saved: you are there.': 'اتحفظ: إنت هناك.', 'You can only edit your own notes': 'تقدر تعدل ملاحظاتك إنت بس', 'You can only delete your own notes': 'تقدر تشيل ملاحظاتك إنت بس',
  'The ticket could not be made. Please try again.': 'مقدرناش نعمل التذكرة. جرب تاني.',
  // customer meetings and visits
  'Customer meetings and visits': 'اجتماعات وزيارات العملاء', 'No meeting or visit with a customer took place in this week, or nobody marked it.': 'مفيش اجتماع ولا زيارة لعميل حصلت الأسبوع ده، أو محدش علّم عليها.', 'Meet­ings': 'اجتماعات', Visits: 'زيارات', 'Same day': 'نفس اليوم', 'Planned before': 'متسجل قبلها', 'Entered later': 'اتسجل بعدها',
  'Only what took place, with a customer named on it. Everybody who was on it counts. Before, same day, later: when it was put into the calendar. This is only to look at: no work grade uses it.': 'اللي حصل فعلا بس، وعليه اسم عميل. كل اللي كان فيه بيتحسب. قبلها ونفس اليوم وبعد كده: يعني اتسجل في التقويم إمتى. ده للفرجة بس: مش داخل في أي تقييم.',
  // what was changed
  'Made it': 'عمله', 'Made it from a message': 'عمله من رسالة', 'Called it off': 'لغاه', 'Put it back again': 'رجّعه', 'Postponed it': 'أجّله', 'no new date yet': 'لسه مفيش ميعاد جديد', 'Marked it done': 'علّم إنه خلص', 'Is coming': 'جاي', 'Is coming after all': 'جاي في الآخر', 'Said no': 'قال لأ', 'Asked for another time': 'طلب ميعاد تاني', 'Kept the time that it has': 'ساب الميعاد زي ما هو', 'It did not take place': 'محصلش', 'It took place': 'حصل', 'Changed it': 'غيّره', 'It is for the whole day': 'بقى لليوم كله', 'It has a time now': 'بقى له ساعة', 'It has no end time any more': 'مبقاش له ساعة نهاية', 'It does not repeat any more': 'مبقاش بيتكرر', 'It repeats without an end': 'بيتكرر من غير نهاية', 'No place': 'من غير مكان', 'New link': 'رابط جديد', 'No link': 'من غير رابط', 'Changed what it is about': 'غيّر الموضوع', 'Changed the customer': 'غيّر العميل', 'Somebody else has it now': 'بقى مع حد تاني',
  // when something does not work: the words of the server
  'Something is missing. Please open it again.': 'فيه حاجة ناقصة. افتحه تاني.', 'This entry is no longer in the calendar.': 'الميعاد ده مبقاش في التقويم.', 'The calendar could not be read. Nothing was changed. Please try again.': 'مقدرناش نقرا التقويم. مفيش حاجة اتغيرت. جرب تاني.', 'It could not be saved. Nothing was changed. Please try again.': 'مقدرناش نحفظه. مفيش حاجة اتغيرت. جرب تاني.', 'It could not be saved. Please try again.': 'مقدرناش نحفظه. جرب تاني.', 'It could not be saved. Please check your connection and try again.': 'مقدرناش نحفظه. بص على النت وجرب تاني.', 'It could not be read. Nothing was changed. Please try again.': 'مقدرناش نقراه. مفيش حاجة اتغيرت. جرب تاني.', 'It could not be read. Please try again.': 'مقدرناش نقراه. جرب تاني.',
  'Only the person who made it, the person it is given to, or a manager can change this.': 'اللي عمله، أو اللي معاه، أو المدير بس اللي يقدر يغير ده.', 'Type a title.': 'اكتب عنوان.', 'Choose the day.': 'اختار اليوم.', 'Choose the time.': 'اختار الساعة.', 'It can take from 5 minutes to 24 hours.': 'المدة من 5 دقايق لحد 24 ساعة.', 'Say which clock this time is on: New York or Cairo.': 'قول الساعة دي بتوقيت إيه: نيويورك ولا القاهرة.', 'That time has passed already.': 'الميعاد ده عدّى.', 'Choose who is on it, from the people who work here now.': 'اختار مين فيه، من اللي شغالين هنا دلوقتي.', 'The last day is before the first one.': 'آخر يوم قبل أول يوم.', 'The link must start with https://': 'الرابط لازم يبدأ بـ https://', 'That is too long.': 'ده طويل أوي.', 'This repeating entry already has a day on that date. Choose another day.': 'الميعاد المتكرر ده له يوم في التاريخ ده فعلا. اختار يوم تاني.', 'This day is over. Open the next one to change all that come after it.': 'اليوم ده عدّى. افتح اللي بعده عشان تغير كل اللي جاي.',
  'To change how it repeats, choose “This one and all that come after it”.': 'عشان تغير التكرار اختار «ده وكل اللي بعده».', 'It was called off. Put it back first.': 'ده اتلغى. رجّعه الأول.', 'It is not called off.': 'ده مش ملغي.', 'Nothing was changed.': 'مفيش حاجة اتغيرت.', 'You are not on this one.': 'إنت مش في الميعاد ده.', 'This customer was not found.': 'ملقيناش العميل ده.', 'Type the note first.': 'اكتب الملاحظة الأول.', 'This note is no longer there.': 'الملاحظة دي مبقتش موجودة.', 'Only the person who wrote it, or a manager, can change this note.': 'اللي كتبها أو المدير بس اللي يقدر يعدل الملاحظة دي.', 'This was answered already.': 'ده اترد عليه فعلا.', 'That is the time it has now.': 'ده نفس الميعاد اللي هو فيه.', 'It has not started yet. To take it out, call it off.': 'لسه مبدأش. لو عايز تشيله الغيه.', 'Say in a few words why it did not take place.': 'قول في كلمتين محصلش ليه.', 'It is marked as done already.': 'متعلم إنه خلص فعلا.', 'This is not switched on yet.': 'ده لسه مش شغال.',
  'Working hours are not switched on yet.': 'مواعيد الشغل لسه مش شغالة.', 'Only a super admin can change the working hours.': 'السوبر أدمن بس اللي يقدر يغير مواعيد الشغل.', 'Only a super admin can set days off. You can ask for them.': 'السوبر أدمن بس اللي يحط أجازات. إنت تقدر تطلبها.', 'Choose from when to when.': 'اختار من إمتى لحد إمتى.', 'Say which clock it is: New York or Cairo.': 'قول بتوقيت إيه: نيويورك ولا القاهرة.', 'Choose the first and the last day.': 'اختار أول يوم وآخر يوم.', 'Choose days from a month ago to a year from now.': 'اختار أيام من شهر فات لحد سنة قدام.', 'That is too much at once. Choose fewer people or fewer days.': 'ده كتير مرة واحدة. اختار ناس أقل أو أيام أقل.', 'Choose somebody who works here now.': 'اختار حد شغال هنا دلوقتي.', 'Only a part of the days was changed. Please look at them again.': 'جزء بس من الأيام اتغير. بص عليهم تاني.', 'The old days could not be written to the log, so nothing was changed. Please try again.': 'مقدرناش نكتب الأيام القديمة في السجل، فمفيش حاجة اتغيرت. جرب تاني.',
  'You cannot see these orders in the Hub, so they cannot be shown in your calendar.': 'الأوردرات دي مش بتظهرلك في الـHub، فمش هينفع تظهر في تقويمك.', 'Your access could not be checked. Nothing was changed. Please try again.': 'مقدرناش نتأكد من صلاحياتك. مفيش حاجة اتغيرت. جرب تاني.', 'Your access could not be checked. Please try again.': 'مقدرناش نتأكد من صلاحياتك. جرب تاني.', 'Your access could not be checked. Nothing was made. Please try again.': 'مقدرناش نتأكد من صلاحياتك. مفيش حاجة اتعملت. جرب تاني.', 'The Calendar is switched off for you.': 'التقويم مقفول عندك.', 'Nothing came with the request.': 'الطلب وصل فاضي.', 'This is not something the calendar can do.': 'دي حاجة التقويم مش بيعملها.', 'It could not be saved. Please look at the calendar before you try again.': 'مقدرناش نحفظه. بص على التقويم قبل ما تجرب تاني.', 'It could not be saved. Please look at it again before you try once more.': 'مقدرناش نحفظه. بص عليه تاني قبل ما تجرب.', 'The changes could not be read. Please try again.': 'مقدرناش نقرا التغييرات. جرب تاني.', 'The working hours could not be read. Please try again.': 'مقدرناش نقرا مواعيد الشغل. جرب تاني.', 'The days of the orders could not be read. Please try again.': 'مقدرناش نقرا أيام الأوردرات. جرب تاني.',
  'Something is missing. Please open the notes again.': 'فيه حاجة ناقصة. افتح الملاحظات تاني.', 'It could not be read. Nothing was made. Please try again.': 'مقدرناش نقراه. مفيش حاجة اتعملت. جرب تاني.', 'Only the people who are on this entry can make a ticket of a note.': 'اللي في الميعاد ده بس يقدروا يعملوا تذكرة من ملاحظة.', 'Choose who does it, from the people who work here now.': 'اختار مين يعملها، من اللي شغالين هنا دلوقتي.', 'Choose the day it has to be done.': 'اختار اليوم اللي لازم تخلص فيه.', 'Tickets are switched off for you.': 'التذاكر مقفولة عندك.', 'Only a decision or an action becomes a ticket.': 'القرار أو المطلوب بس اللي يبقى تذكرة.', 'This note is too long for a ticket.': 'الملاحظة دي طويلة على تذكرة.', 'The ticket could not be saved. Please try again.': 'مقدرناش نحفظ التذكرة. جرب تاني.', 'The ticket could not be saved. Please look at the notes before you try again.': 'مقدرناش نحفظ التذكرة. بص على الملاحظات قبل ما تجرب تاني.',
  'Choose New York time or Cairo time.': 'اختار توقيت نيويورك أو توقيت القاهرة.', 'Only the person who made this entry can say its clock.': 'اللي عمل الميعاد بس هو اللي يقول بتوقيت إيه.', 'Choose 1 to 480 minutes.': 'اختار من 1 لحد 480 دقيقة.', 'Unable to confirm attendance.': 'مقدرناش نسجل الحضور.', 'Unable to confirm attendance. Please retry.': 'مقدرناش نسجل الحضور. جرب تاني.', 'Check-in is unavailable for this meeting.': 'تسجيل الحضور مش متاح للاجتماع ده.', 'Active team account required.': 'لازم حساب شغال في الفريق.', 'Sign in required.': 'لازم تسجل دخول.', 'Checked in.': 'سجلنا حضورك.', 'Note was not saved.': 'الملاحظة متحفظتش.'
};

var D = '(Sun|Mon|Tue|Wed|Thu|Fri|Sat)(?:day|sday|nesday|rsday|urday)?';
var M = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*';
var T = '(\\d{1,2}(?::\\d\\d)? ?(?:AM|PM))';
var Z = '(New York|Cairo|NY)';
function re(s) { return new RegExp('^' + s + '$', 'i'); }
function side(d) { return d ? ' (' + day(d) + ')' : ''; }
var LABEL = { 'Day off': 'أجازة', Busy: 'مشغول', Why: 'السبب', Customer: 'العميل', Where: 'المكان', Place: 'المكان', 'Working hours': 'مواعيد الشغل', Ticket: 'تذكرة', 'Was there': 'كان هناك', 'Checked in': 'سجل حضوره', '✓ Was there': '✓ كان هناك', '✓ Checked in': '✓ سجل حضوره', 'The free day of that week': 'يوم أجازة الأسبوع ده', 'New title': 'عنوان جديد' };
var TYPED = ['New title', 'Place', 'Why', 'Customer', 'Where']; // behind these stands what a person typed
// what has a number, a day or a name in it. x = the parts that were found, t = the same work for a part
var FORMS = [
  [re(T), function (x) { return clock(x[1]); }],
  [re(T + ' ' + Z + '(?: \\(' + D + '\\))?'), function (x) { return clock(x[1]) + ' ' + zone(x[2]) + side(x[3]); }],
  [re('(\\d{1,2}:\\d\\d(?: ?(?:AM|PM))?) to ' + T + '(?: \\(' + D + '\\))?(?: ' + Z + '(?: \\(' + D + '\\))?)?'), function (x) { return 'من ' + clock(x[1]) + ' لحد ' + clock(x[2]) + side(x[3]) + (x[4] ? ' ' + zone(x[4]) : '') + side(x[5]); }],
  [re('from ' + T + ' ' + Z), function (x) { return 'من ' + clock(x[1]) + ' ' + zone(x[2]); }],
  [re(D + ', ' + M + ' (\\d{1,2})'), function (x) { return day(x[1]) + ' ' + x[3] + ' ' + month(x[2]); }],
  [re(M + ' (\\d{1,2})'), function (x) { return x[2] + ' ' + month(x[1]); }],
  [re(M + ' (\\d{4})'), function (x) { return month(x[1]) + ' ' + x[2]; }],
  [re(M + ' (\\d{1,2}),? (\\d{4})'), function (x) { return x[2] + ' ' + month(x[1]) + ' ' + x[3]; }],
  [re('(?:' + D + ', )?' + M + ' (\\d{1,2})(?:, (\\d{4}))?(?:,| at| ·)? ' + T + '(?: (?:ET|EST|EDT))?'), function (x) { return (x[1] ? day(x[1]) + ' ' : '') + x[3] + ' ' + month(x[2]) + (x[4] ? ' ' + x[4] : '') + ' الساعة ' + clock(x[5]) + ' نيويورك'; }],
  [re(M + ' (\\d{1,2}) to (?:' + M + ' )?(\\d{1,2})'), function (x) { return x[3] ? 'من ' + x[2] + ' ' + month(x[1]) + ' لحد ' + x[4] + ' ' + month(x[3]) : 'من ' + x[2] + ' لحد ' + x[4] + ' ' + month(x[1]); }],
  [re('(' + D + ', ' + M + ' \\d{1,2}) to (' + D + ', ' + M + ' \\d{1,2})'), function (x, t) { return 'من ' + t(x[1]) + ' لحد ' + t(x[4]); }],
  [re('from (' + D + ', ' + M + ' \\d{1,2})'), function (x, t) { return 'من ' + t(x[1]); }],
  [re('(Su|Mo|Tu|We|Th|Fr|Sa)'), function (x) { return { su: 'أحد', mo: 'اتنين', tu: 'تلات', we: 'أربع', th: 'خميس', fr: 'جمعة', sa: 'سبت' }[x[1].toLowerCase()]; }],
  [re('(Sun|Mon|Tue|Wed|Thu|Fri|Sat)'), function (x) { return day(x[1]); }],
  [re(Z), function (x) { return zone(x[1]); }],
  [re(Z + ' time'), function (x) { return 'توقيت ' + zone(x[1]); }],
  [re('(\\d+) minutes?'), function (x) { return minutesAr(x[1]); }],
  [re('(\\d+) hours?'), function (x) { return hoursAr(x[1]); }],
  [re('(\\d+) hours? (\\d+) minutes'), function (x) { return hoursAr(x[1]) + ' و' + minutesAr(x[2]); }],
  [re('In (\\d+) minutes?'), function (x) { return 'بعد ' + minutesAr(x[1]); }],
  [re('(\\d+) people'), function (x) { return peopleAr(x[1]); }],
  [re('(\\d+) (?:entry|entries)'), function (x) { return entriesAr(x[1]); }],
  [re('One entry'), function () { return 'ميعاد واحد'; }],
  [re('\\+?(\\d+) more'), function (x) { return 'كمان ' + x[1]; }],
  [re('and (\\d+) more'), function (x) { return 'وكمان ' + x[1]; }],
  [re('every (\\d+) (days|weeks|months)'), function (x) { return 'كل ' + (x[2] === 'days' ? daysAr(x[1]) : x[2] === 'weeks' ? count(x[1], 'أسبوع', 'أسبوعين', 'أسابيع', 'أسبوع') : count(x[1], 'شهر', 'شهرين', 'شهور', 'شهر')); }],
  [re('(every .+) until (' + D + ', ' + M + ' \\d{1,2})'), function (x, t) { return t(x[1]) + ' لحد ' + t(x[2]); }],
  [re('Busy until ' + T), function (x) { return 'مشغول لحد ' + clock(x[1]); }],
  // names in the middle of a sentence
  [/^This is (.+)'s calendar\. A new entry you make here is for (.+)\.$/, function (x) { return 'ده تقويم ' + x[1] + '. أي ميعاد جديد تعمله هنا هيبقى ليه.'; }],
  [/^One of your entries does not say which clock the time is on$/, function () { return 'واحد من مواعيدك مش مكتوب هو بتوقيت إيه'; }],
  [/^(\d+) of your entries do not say which clock the time is on$/, function (x) { return entriesAr(x[1]) + ' من مواعيدك مش مكتوب بتوقيت إيه'; }],
  [/^(.+), in your calendar$/, function (x, t) { return t(x[1]) + ' في تقويمك'; }],
  [/^(.+), in (.+)'s calendar$/, function (x, t) { return t(x[1]) + ' في تقويم ' + x[2]; }],
  [/^(.+), (.+): (you have|(.+) has) two things\.$/, function (x, t) { return t(x[1]) + '، ' + t(x[2]) + ': ' + (x[3] === 'you have' ? 'عندك' : x[4] + ' عنده') + ' حاجتين.'; }],
  [/^First free time for (.+):$/, function (x, t) { return 'أول وقت فاضي ' + (x[1] === 'you' ? 'ليك' : x[1] === 'everybody on it' ? 'لكل اللي فيه' : 'لـ' + t(x[1])) + ':'; }],
  [/^Move “(.+)”$/, function (x) { return 'انقل «' + x[1] + '»'; }],
  [/^It was on (.+)$/, function (x, t) { return 'كان ' + t(x[1]); }],
  [/^It is on (.+)$/, function (x, t) { return 'هو ' + t(x[1]); }],
  [/^Notes \((\d+)\)$/, function (x) { return 'ملاحظات (' + x[1] + ')'; }],
  [/^(.+) \((\d+)\)$/, function (x, t) { var a = t(x[1]); return a === x[1] ? null : a + ' (' + x[2] + ')'; }],
  [re('Open (' + D + ', ' + M + ' \\d{1,2})'), function (x, t) { return 'افتح ' + t(x[1]); }],
  [/^Open (.+), (\d+) (?:entry|entries)$/, function (x, t) { return 'افتح ' + t(x[1]) + '، ' + entriesAr(x[2]); }],
  [/^(.+), (\d+) (?:entry|entries)$/, function (x, t) { return t(x[1]) + '، ' + entriesAr(x[2]); }],
  [/^New at (.+) on (.+)$/, function (x, t) { return 'جديد ' + t(x[1]) + ' ' + t(x[2]); }],
  [/^Nothing on (.+)\.$/, function (x, t) { return 'مفيش حاجة ' + t(x[1]) + '.'; }],
  [/^Nothing from (.+) to (.+)\.$/, function (x, t) { return 'مفيش حاجة من ' + t(x[1]) + ' لحد ' + t(x[2]) + '.'; }],
  [/^Moved from (.+?)\.?$/, function (x, t) { return 'اتنقل من ' + t(x[1]); }],
  [/^(Day off|Busy|Why|Customer|Where|Place|Working hours|Ticket|Was there|Checked in|✓ Was there|✓ Checked in|The free day of that week|New title): ?(.*)$/, function (x, t) { return LABEL[x[1]] + ': ' + (TYPED.indexOf(x[1]) !== -1 ? known(x[2]) : t(x[2])); }],
  [/^With no end it counts as (.+) when the Hub looks who is free\.$/, function (x, t) { return 'من غير نهاية بيتحسب ' + t(x[1]) + ' لما الـHub يشوف مين فاضي.'; }],
  [/^First time (.+) is free$/, function (x, t) { return 'أول وقت ' + t(x[1]) + ' فاضي فيه'; }],
  [/^All free hours of (.+)$/, function (x, t) { return 'كل الأوقات الفاضية ' + t(x[1]); }],
  [/^Take (.+)$/, function (x, t) { return 'خد ' + t(x[1]); }],
  [/^Nobody is free together for (.+) on (.+)\.$/, function (x, t) { return 'مفيش وقت كلهم فاضيين فيه ' + t(x[1]) + ' ' + t(x[2]) + '.'; }],
  [/^When you are free on (.+)$/, function (x, t) { return 'إنت فاضي إمتى ' + t(x[1]); }],
  [/^When all (\d+) are free on (.+)$/, function (x, t) { return 'الـ' + x[1] + ' فاضيين إمتى ' + t(x[2]); }],
  [/^When (.+) is free on (.+)$/, function (x, t) { return x[1] + ' فاضي إمتى ' + t(x[2]); }],
  [/^works (.+)$/, function (x, t) { return 'شغال ' + t(x[1]); }],
  [/^(You are|They are) on (one entry|\d+ entries) in these days:$/, function (x) { return (x[1] === 'You are' ? 'عندك ' : 'عندهم ') + entriesAr(parseInt(x[2], 10) || 1) + ' في الأيام دي:'; }],
  [/^Whoever made (it|one of them) is told\.$/, function (x) { return 'اللي عمل' + (x[1] === 'it' ? 'ه' : ' واحد فيهم') + ' هيوصله خبر.'; }],
  [/^Your request goes to (.+)\.$/, function (x) { return 'طلبك هيروح لـ ' + bosses(x[1]) + '.'; }],
  [/^Your request( .+?)? went to (.+)\.$/, function (x) { return 'طلبك' + (x[1] || '') + ' راح لـ ' + bosses(x[2]) + '.'; }],
  [/^Your request( .+?)? is saved, but the message to (.+) did not go out\.$/, function (x) { return 'طلبك' + (x[1] || '') + ' اتحفظ، بس الرسالة لـ ' + bosses(x[2]) + ' مراحتش.'; }],
  [/^You asked for these days already: (.+) is waiting\.$/, function (x) { return 'طلبت الأيام دي قبل كده: ' + (x[1] === 'your request' ? 'طلبك' : x[1]) + ' مستني.'; }],
  [/^(\d+) (?:person is|people are|person was|people were) told\.$/, function (x) { return x[1] === '1' ? 'وصل خبر لشخص واحد.' : 'وصل خبر لـ ' + peopleAr(x[1]) + '.'; }],
  [/^(\d+) (?:day was|days were) taken away\.$/, function (x) { return 'اتشال ' + daysAr(x[1]) + '.'; }],
  [/^Saved: (New York|Cairo) time$/, function (x) { return 'اتحفظ: توقيت ' + zone(x[1]); }],
  [/^Saved: (.+?)( for (\d+) days)?\.$/, function (x) { return 'اتحفظ: ' + x[1] + (x[3] ? ' لـ ' + daysAr(x[3]) : '') + '.'; }],
  [/^(.+) for (\d+) days\.$/, function (x, t) { return t(x[1]) + ' لـ ' + daysAr(x[2]) + '.'; }],
  [/^(.+), for all days to come$/, function (x, t) { return t(x[1]) + '، لكل الأيام الجاية'; }],
  [/^It was saved the first time already: (.+), (.+)\. Open it to change it\.$/, function (x, t) { return 'اتحفظ من أول مرة: ' + x[1] + '، ' + t(x[2]) + '. افتحه لو عايز تغيره.'; }],
  [/^(\d+) questions left$/, function (x) { return 'فاضل ' + count(x[1], 'سؤال', 'سؤالين', 'أسئلة', 'سؤال'); }],
  [/^Save and invite (.+)$/, function (x, t) { return 'احفظ واعزم ' + t(x[1]); }],
  [/^(\d+) are not free$/, function (x) { return peopleAr(x[1]) + ' مش فاضيين'; }],
  [/^(.+) is free$/, function (x) { return x[1] + ' فاضي'; }],
  [/^(.+): (Busy until .+|May be busy|Day off|Not at work|Free)$/, function (x, t) { return t(x[1]) + ': ' + t(x[2]); }],
  [/^By (.+?), (.+)$/, function (x, t) { return 'اللي عملها ' + t(x[1]) + '، ' + t(x[2]); }],
  [/^By (.+)$/, function (x, t) { return 'اللي عملها ' + t(x[1]); }],
  [/^(.+) will be told at once\.$/, function (x, t) { return 'هيوصل خبر على طول لـ ' + t(x[1].replace(/ and /g, ' و')) + '.'; }],
  [/^(.+) made it and can change it\.$/, function (x, t) { return t(x[1]) + ' اللي عمله ويقدر يغيره.'; }],
  [/^Nothing was changed since it was made by (.+)\.$/, function (x, t) { return 'مفيش حاجة اتغيرت من ساعة ما ' + (x[1] === 'you' ? 'إنت عملته' : t(x[1]) + ' عمله') + '.'; }],
  [/^(.+) \(cannot come\)$/, function (x, t) { return (/You$/.test(x[1]) ? t(x[1]) : x[1]) + ' (مش جاي)'; }],
  [/^= (.+), if this is Cairo time$/, function (x, t) { return '= ' + t(x[1]) + '، لو ده بتوقيت القاهرة'; }],
  [/^= (.+)$/, function (x, t) { return '= ' + t(x[1]); }],
  [/^\((.+)\)$/, function (x, t) { return '(' + t(x[1]) + ')'; }],
  [/^from ([^,\d]+)$/, function (x) { return 'من ' + x[1]; }],
  [/^You asked for (.+)\.$/, function (x, t) { return 'طلبت ' + t(x[1]) + '.'; }],
  [/^(\d+) more (?:person asks|people ask) for another time: press Open it\.$/, function (x) { return 'كمان ' + peopleAr(x[1]) + ' طالب ميعاد تاني: دوس افتحه.'; }],
  [/^(Meeting|Visit|Call|Task|Reminder|Deadline|Entry), notes$/, function (x, t) { return t(x[1]) + '، ملاحظات'; }],
  [/^first at (.+)$/, function (x, t) { return 'أول واحد ' + t(x[1]); }],
  [/^It counts as active time until (.+), New York time\.$/, function (x, t) { return 'محسوب وقت شغل لحد ' + t(x[1]) + ' بتوقيت نيويورك.'; }],
  [/^There was a ticket already: (.+)\.$/, function (x) { return 'كان فيه تذكرة فعلا: ' + x[1] + '.'; }],
  [/^Ticket (.+) is made\.$/, function (x) { return 'التذكرة ' + x[1] + ' اتعملت.'; }],
  [/^(Resolved|Closed) by (.+)$/, function (x, t) { return t(x[1]) + '، اللي عملها ' + t(x[2]); }],
  [/^For (.+)$/, function (x, t) { return 'لـ ' + t(x[1]); }],
  [/^due (.+)$/, function (x, t) { return 'لحد ' + t(x[1]); }],
  [/^✉ Send a message about this [a-z]+$/, function () { return '✉ ابعت رسالة عن ده'; }], [/^Messages about this [a-z]+$/, function () { return 'رسايل عن ده'; }], // v55.83-ALY
  [/^Written by (.+)$/, function (x, t) { return 'اللي كتبها ' + t(x[1]); }],
  [/^Your link was made on (.+?)\. It was last read on (.+)\.$/, function (x, t) { return 'اللينك بتاعك اتعمل ' + t(x[1]) + '. وآخر مرة اتقرا ' + t(x[2]) + '.'; }],
  [/^Your link was made on (.+?)\. Nothing has read it yet\.$/, function (x, t) { return 'اللينك بتاعك اتعمل ' + t(x[1]) + '. ولسه محدش قراه.'; }],
  [/^(\d+) more waits? for you: (.+)$/, function (x) { return 'لسه ' + x[1] + ' مستنيك: ' + x[2]; }],
  [/^(\d+) more waits? for you$/, function (x) { return 'لسه ' + x[1] + ' مستنيك'; }],
  // what was changed
  [/^(Called it off|Put it back|Is coming|Kept the time that it has|Asked for another time)( \(this day and all after it\))?(?:: (.+))?$/, function (x, t) { return (x[1] === 'Put it back' ? 'رجّعه' : t(x[1])) + (x[2] ? ' (اليوم ده وكل اللي بعده)' : '') + (x[3] ? ': ' + t(x[3]) : ''); }],
  [/^(.+) \(this day and all after it\)$/, function (x, t) { return t(x[1]) + ' (اليوم ده وكل اللي بعده)'; }],
  [/^(Said no|It did not take place): (.+)$/, function (x, t) { return t(x[1]) + ': ' + known(x[2]); }],
  [/^Said which clock it is: (.+)$/, function (x, t) { return 'قال هو بتوقيت إيه: ' + t(x[1]); }],
  [/^Made ticket (.*) of a note$/, function (x) { return 'عمل تذكرة ' + x[1] + ' من ملاحظة'; }],
  [/^Moved it from (.+) to (.+)$/, function (x, t) { return 'نقله من ' + t(x[1]) + ' لـ ' + t(x[2]); }],
  [/^Added (.+)$/, function (x, t) { return 'ضاف ' + t(x[1]); }],
  [/^Took off (.+)$/, function (x, t) { return 'شال ' + t(x[1]); }],
  [/^It takes (.+) now$/, function (x, t) { return 'مدته بقت ' + t(x[1]); }],
  [/^It repeats: (.+)$/, function (x, t) { return 'بيتكرر: ' + t(x[1]); }],
  [/^It repeats until (.+)$/, function (x, t) { return 'بيتكرر لحد ' + t(x[1]); }],
  [/^It is a (.+)$/, function (x, t) { return 'بقى ' + t(x[1]); }],
  [/^Error(?: posting note)?: (.+)$/, function (x, t) { return 'مشكلة: ' + t(x[1]); }],
  [/^✓ (.+)$/, function (x, t) { return '✓ ' + t(x[1]); }]
];
function bosses(s) { return s.replace(/ \(your manager\)/g, ' (مديرك)').replace(/ and /g, ' و'); }
export function knownAr(s) { return known(String(s || '')); }
function known(s) { return Object.prototype.hasOwnProperty.call(EXACT, s) ? EXACT[s] : s; } // typed by a person, or one of the reasons to press
var AR_LETTER = /[\u0600-\u06ff]/;
var LATIN = /[A-Za-z]/;
export function hasLatin(s) { return LATIN.test(String(s || '')); }
function each(list, join) { var changed = false; var out = list.map(function (p) { var a = one(p); if (a !== p) { changed = true; } return a; }); return changed ? out.join(join) : null; }
// "One sentence. Another one." → the two. A dot in a number or a web address is no end
function sentences(s) { var out = []; var from = 0; var r = /[.?!] (?=[^a-z])/g; var m; while ((m = r.exec(s))) { out.push(s.slice(from, m.index + 1)); from = m.index + 2; } out.push(s.slice(from)); return out; }

// two = there are two sentences: only the forms that are made of two are tried
function form(s, two) {
  for (var i = 0; i < FORMS.length; i++) { if (two && FORMS[i][0].source.indexOf('\\. ') === -1) { continue; } var x = s.match(FORMS[i][0]); if (x) { var a = FORMS[i][1](x, one); if (a !== null && a !== undefined) { return a; } } }
  return null;
}
function one(s) {
  if (!s || (!LATIN.test(s) && !/[←→]/.test(s))) { return s; }
  if (Object.prototype.hasOwnProperty.call(EXACT, s)) { return EXACT[s]; } if (/[^.]\.$/.test(s) && Object.prototype.hasOwnProperty.call(EXACT, s.slice(0, -1))) { return EXACT[s.slice(0, -1)] + '.'; }
  if (AR_LETTER.test(s)) { // the English words with their Arabic beside them: the Arabic is enough
    var cut = [' · ', ' / '].filter(function (x) { return s.indexOf(x) !== -1; })[0]; var two = cut ? s.split(cut) : [];
    return two.length === 2 && LATIN.test(two[0]) && !AR_LETTER.test(two[0]) && !LATIN.test(two[1]) ? two[1] : cut === ' · ' ? each(two, cut) || s : s;
  }
  var parts = sentences(s); var got = form(s, parts.length > 1); if (got) { return got; }
  got = s.indexOf(' · ') !== -1 ? each(s.split(' · '), ' · ') : null; if (got) { return got; }
  if (parts.length > 1) { got = each(parts, ' ') || form(s, false); if (got) { return got; } }
  if (/[^.]\.$/.test(s)) { var bare = one(s.slice(0, -1)); if (bare !== s.slice(0, -1)) { return bare + '.'; } }
  if (s.indexOf(', ') !== -1) { got = each(s.split(', '), '، '); if (got) { return got; } }
  return s;
}
// The Arabic of what stands on the screen; the blanks around it stay
export function arabic(s) {
  var m = String(s == null ? '' : s).match(/^(\s*)([\s\S]*?)(\s*)$/); var p = m[2].match(/^(· )?([\s\S]*?)( ·|:)?$/);
  var whole = p[1] ? m[2] : one(m[2]); if (whole !== m[2]) { return m[1] + whole + m[3]; }
  return m[1] + (p[1] || '') + (p[1] || p[3] ? one(p[2]) : p[2]) + (p[3] || '') + m[3];
}
