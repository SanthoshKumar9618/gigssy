"""Who and what is in the local demo database. Only data; ``seed_demo.py`` creates it.

Invented people. Emails end in ``.test`` (reserved, never delivered to anybody).
Every category has at least one open gig and one finished gig, posted by a client it fits.
"""
# ruff: noqa: E501  (one row per person / gig reads better than wrapped text)

from __future__ import annotations

from dataclasses import dataclass, field

AREAS = {
    "Indiranagar": (12.9719, 77.6412),
    "Koramangala": (12.9352, 77.6245),
    "Jayanagar": (12.9250, 77.5938),
    "HSR Layout": (12.9116, 77.6474),
    "Whitefield": (12.9698, 77.7500),
    "MG Road": (12.9756, 77.6066),
    "Malleshwaram": (13.0031, 77.5643),
    "Bellandur": (12.9304, 77.6784),
}


@dataclass(frozen=True)
class Person:
    name: str
    phone: str
    area: str
    joined: int  # days ago
    bio: str = ""
    skills: tuple[str, ...] = ()
    role: str = "app"  # app | reviewer | admin
    kyc: str = "verified"  # verified | review | rejected | none
    police: str = "none"  # cleared | review | rejected | none
    plan: tuple[str, int] | None = None  # (plan, bought days ago)

    @property
    def email(self) -> str:
        return self.name.lower().replace(" ", ".") + "@gigssy-demo.test"


PEOPLE: dict[str, Person] = {
    # staff
    "meera": Person("Meera Nair", "+919000030001", "MG Road", 95, role="admin", kyc="none"),
    "karthik": Person("Karthik Rao", "+919000030002", "MG Road", 95, role="admin", kyc="none"),
    "anjali": Person("Anjali Desai", "+919000030003", "MG Road", 90, role="reviewer", kyc="none"),
    # clients
    "priya": Person("Priya Sharma", "+919000031427", "Indiranagar", 88, "Runs a small events company. Hires staff for fests, launches and meetups."),
    "arjun": Person("Arjun Menon", "+919000031586", "Koramangala", 84, "Home kitchen serving office lunches in Koramangala."),
    "lakshmi": Person("Lakshmi Iyer", "+919000031739", "Jayanagar", 80, "Parent of two, and owner of a very energetic beagle."),
    "farhan": Person("Farhan Khan", "+919000031864", "HSR Layout", 76, "Owner of a specialty coffee cafe in HSR Layout."),
    "sneha": Person("Sneha Kulkarni", "+919000031912", "Whitefield", 72, "Wedding planner covering East Bengaluru."),
    "vikram": Person("Vikram Shetty", "+919000031358", "Bellandur", 66, "Runs a furniture and storage business with a small warehouse."),
    "deepa": Person("Deepa Hegde", "+919000031643", "MG Road", 60, "Boutique owner near Commercial Street."),
    "ramesh": Person("Ramesh Gowda", "+919000031275", "Whitefield", 55, "Secretary of an apartment owners' association."),
    "anita": Person("Anita Bhat", "+919000031498", "Malleshwaram", 48, "Retired teacher living with her mother."),
    "sanjay": Person("Sanjay Patil", "+919000031821", "Koramangala", 35, "Shifts offices and changes plans often."),
    "rahul": Person("Rahul Verma", "+919000031067", "Koramangala", 12, "Small office, occasional help needed.", kyc="rejected"),
    # workers
    "ravi": Person("Ravi Kumar", "+919000032415", "Indiranagar", 85, "Event staff on weekends, own scooter. 3 years of college fests.", ("event_staff", "delivery", "catering", "promoter"), plan=("half_year", 56)),
    "divya": Person("Divya Nair", "+919000032538", "Koramangala", 82, "Delivery and errands around Koramangala, quick and careful.", ("delivery", "other", "office_help"), plan=("half_year", 53)),
    "suresh": Person("Suresh Babu", "+919000032671", "Jayanagar", 78, "Ex-hotel staff. Weddings, ushering and catering.", ("event_staff", "catering", "retail_staff"), plan=("year", 50)),
    "ananya": Person("Ananya Reddy", "+919000032794", "Jayanagar", 74, "Animal lover, walks dogs mornings and evenings.", ("dog_walking", "other"), plan=("half_year", 46)),
    "irfan": Person("Mohammed Irfan", "+919000032826", "HSR Layout", 70, "Barista and cafe helper, also does stage crew.", ("retail_staff", "event_staff", "decoration"), plan=("half_year", 42)),
    "manju": Person("Manjunath Swamy", "+919000032943", "Bellandur", 68, "Driver for 9 years, clean record, knows every shortcut.", ("driving", "delivery"), police="cleared", plan=("year", 40)),
    "shalini": Person("Shalini Rao", "+919000032157", "Jayanagar", 64, "MSc Maths. Teaches classes 6 to 12, CBSE and ICSE.", ("tuition", "senior_tech"), police="cleared", plan=("half_year", 36)),
    "ganesh": Person("Ganesh Murthy", "+919000032268", "Whitefield", 62, "Electrician and plumber, own tools.", ("handyman",), police="cleared", plan=("half_year", 34)),
    "kamala": Person("Kamala Devi", "+919000032379", "Indiranagar", 58, "South and North Indian home cooking, also deep cleaning.", ("home_cook", "house_cleaning"), police="cleared", plan=("half_year", 30)),
    "basava": Person("Basavaraj Patil", "+919000032481", "Whitefield", 54, "Ex-serviceman, night and event security.", ("security_guard",), police="cleared", plan=("half_year", 26)),
    "joseph": Person("Joseph Fernandes", "+919000032592", "Whitefield", 50, "Certified lifeguard and swimming coach.", ("lifeguard",), police="cleared", plan=("month", 20)),
    "nandini": Person("Nandini Prasad", "+919000032613", "MG Road", 46, "Photographer: products, birthdays and small weddings.", ("photo_video", "decoration"), plan=("half_year", 16)),
    "mahesh": Person("Mahesh Yadav", "+919000032724", "Bellandur", 44, "Strong and careful. Shifting, loading, packing.", ("movers_helper", "warehouse"), plan=("month", 14)),
    "harish": Person("Harish Naik", "+919000032835", "Malleshwaram", 40, "Gardens, terrace plants and drip lines.", ("gardening", "other"), plan=("month", 10)),
    "asha": Person("Asha Prabhu", "+919000032946", "Malleshwaram", 33, "Patient with seniors: phones, UPI, video calls.", ("senior_tech", "office_help"), police="cleared", plan=("month", 3)),
    "pooja": Person("Pooja Joshi", "+919000032051", "Indiranagar", 28, "Promoter for brand activations and sampling.", ("promoter", "event_staff", "retail_staff")),
    "kavya": Person("Kavya Shetty", "+919000032162", "Indiranagar", 20, "Design student, free most evenings and weekends.", ("event_staff", "decoration"), plan=("month", 0)),
    "prakash": Person("Prakash Jain", "+919000032273", "Koramangala", 29, "Looking for weekend work.", ("event_staff", "delivery")),
    "naveen": Person("Naveen Das", "+919000032384", "MG Road", 45, "New to Gigssy, looking for weekend work.", ("event_staff", "warehouse")),
    "bharath": Person("Bharath Raj", "+919000032495", "HSR Layout", 25, "Loading and delivery.", ("delivery",)),
    "rohan": Person("Rohan Pillai", "+919000032506", "HSR Layout", 22, "Moving to Kochi soon.", ("delivery",)),
    # waiting for staff
    "kiran": Person("Kiran Achar", "+919000032617", "Jayanagar", 1, "College student.", ("delivery",), kyc="review"),
    "zoya": Person("Zoya Ahmed", "+919000032728", "Indiranagar", 2, "Makeup and event help.", ("event_staff",), kyc="review"),
    "tejas": Person("Tejas Kamath", "+919000032839", "HSR Layout", 1, "Swimmer and driver.", ("driving",), kyc="review"),
    "geeta": Person("Geeta Menon", "+919000032940", "Whitefield", 15, "Cooks Kerala food.", ("home_cook",), police="review"),
    "imran": Person("Imran Sheikh", "+919000032058", "Bellandur", 18, "Cab driver.", ("driving",), police="rejected"),
    "neha": Person("Neha Gupta", "+919000032169", "Koramangala", 0, kyc="none"),
}  # fmt: skip


@dataclass(frozen=True)
class Hire:
    worker: str
    note: str
    by_client: tuple[int, str] | None = None  # (stars, comment) the client gave
    by_worker: tuple[int, str] | None = None
    paid: bool = True  # the worker ticked "received"


@dataclass(frozen=True)
class Gig:
    client: str
    area: str
    category: str
    title: str
    text: str
    rupees: int
    unit: str  # hour | half_day | day | fixed
    hours: int
    at: int  # start hour in India
    day: int  # open gigs: days from today; finished gigs: days ago
    slots: int = 1
    note: str | None = None
    waiting: dict[str, str] = field(default_factory=dict)  # open gigs: worker -> note
    hires: tuple[Hire, ...] = ()  # finished gigs


OPEN: list[Gig] = [
    Gig("priya", "Indiranagar", "event_staff", "Stage crew for a college fest", "Set up chairs and lights, help bands on and off stage. Shoes required.", 800, "day", 8, 9, 2, 3, "+ lunch and snacks",
        waiting={"kavya": "Free all day, I volunteered at our fest last year.", "suresh": "Handled bigger events at my hotel.", "pooja": "Can bring one more helper if needed.", "ravi": "Did stage crew for 3 concerts."}),
    Gig("arjun", "Koramangala", "delivery", "Lunch delivery, 15 boxes within 3 km", "Pickup at 12:15 from my kitchen, 15 boxes to 4 offices nearby.", 500, "fixed", 2, 12, 1, 1, None,
        waiting={"divya": "Same route as last time, happy to do it.", "ravi": "I'm nearby at lunch time."}),
    Gig("lakshmi", "Jayanagar", "tuition", "Maths tuition for class 8", "One-hour session at home before the unit test, CBSE syllabus.", 500, "hour", 1, 17, 2, waiting={"shalini": "I teach class 8 CBSE three days a week."}),
    Gig("lakshmi", "Jayanagar", "dog_walking", "Morning walk for a beagle", "45 minutes around the park. He is friendly and pulls a little.", 250, "fixed", 1, 7, 3, waiting={"ananya": "Happy to walk him again!"}),
    Gig("deepa", "MG Road", "driving", "Driver for a day trip to Mysuru", "My own car, automatic. Leave at 7, back by evening.", 1800, "day", 12, 7, 3, 1, "+ food and tolls", waiting={"manju": "Drive to Mysuru every month."}),
    Gig("anita", "Malleshwaram", "senior_tech", "Teach my mother UPI and video calls", "She is 74 and patient. New Android phone, Kannada preferred.", 400, "hour", 2, 11, 2, waiting={"asha": "I speak Kannada and go slowly."}),
    Gig("sneha", "Whitefield", "catering", "Serving staff for an engagement dinner", "Serve 120 guests, clear plates, keep the buffet filled. Black trousers, white shirt.", 900, "day", 6, 17, 4, 4, "+ dinner", waiting={"suresh": "8 years of hotel service."}),
    Gig("ramesh", "Whitefield", "lifeguard", "Lifeguard for a children's pool party", "Apartment pool, about 20 children. Certificate needed.", 1500, "half_day", 4, 10, 4),
    Gig("ramesh", "Whitefield", "security_guard", "Night guard for the apartment gate", "One night while our guard is on leave. Register visitors.", 1100, "day", 10, 20, 2, waiting={"basava": "Ex-serviceman, used to night duty."}),
    Gig("anita", "Malleshwaram", "house_cleaning", "Deep cleaning of a 2BHK", "Kitchen, two bathrooms and windows. Supplies are here.", 1400, "fixed", 5, 10, 3),
    Gig("lakshmi", "Jayanagar", "home_cook", "Cook dinner for 10 guests", "South Indian vegetarian: sambar, two sabjis, payasam.", 1300, "fixed", 4, 16, 3, waiting={"kamala": "I cook for groups of 10 to 25."}),
    Gig("vikram", "Bellandur", "movers_helper", "Two helpers to shift a 1BHK", "Ground floor to second floor, lift available. Truck is booked.", 700, "half_day", 4, 9, 2, 2, "+ tea", waiting={"mahesh": "Done 40+ shiftings."}),
    Gig("vikram", "Bellandur", "warehouse", "Unload and stack 200 cartons", "Flat-pack furniture, about 15 kg each. Gloves given.", 850, "day", 7, 10, 1, 3),
    Gig("farhan", "HSR Layout", "promoter", "Hand out cafe flyers near BDA complex", "500 flyers for our new menu, friendly smile needed.", 600, "fixed", 4, 9, 1, 2, waiting={"pooja": "I live 5 minutes away.", "kavya": "Available tomorrow morning."}),
    Gig("deepa", "MG Road", "retail_staff", "Counter help for the year-end sale", "Billing, folding and helping customers find sizes.", 750, "day", 8, 11, 3, 2, "+ lunch", waiting={"irfan": "Worked at counters for 3 years."}),
    Gig("arjun", "Koramangala", "office_help", "Enter 300 bills into a spreadsheet", "Bring a laptop. Tea and wifi here.", 900, "fixed", 6, 10, 2, waiting={"divya": "Fast typist, own laptop."}),
    Gig("deepa", "MG Road", "photo_video", "Product photos of 40 kurtas", "Plain background, front and back. Edited JPEGs in two days.", 3500, "fixed", 5, 11, 4, waiting={"nandini": "I shoot for two boutiques already."}),
    Gig("sneha", "Whitefield", "decoration", "Flower decoration for a naming ceremony", "Small hall, marigold and jasmine. Flowers are bought.", 1600, "fixed", 4, 6, 5, 2),
    Gig("ramesh", "Whitefield", "handyman", "Fix two leaking taps and a switchboard", "Clubhouse. Parts will be paid for with a bill.", 800, "fixed", 2, 15, 1, waiting={"ganesh": "Can come with all tools."}),
    Gig("anita", "Malleshwaram", "gardening", "Trim hedges and repot terrace plants", "About 30 pots. Soil and pots are here.", 700, "half_day", 4, 8, 4, waiting={"harish": "I do terrace gardens every week."}),
    Gig("farhan", "HSR Layout", "other", "Queue helper for a cafe pop-up", "Give out tokens and answer simple questions.", 550, "half_day", 4, 16, 2),
]  # fmt: skip

DONE: list[Gig] = [
    Gig("priya", "Indiranagar", "event_staff", "Registration desk at a startup meetup", "Check in 150 guests, hand out badges, guide people to the hall.", 900, "day", 6, 10, 52, hires=(Hire("ravi", "Done many meetups, can bring my own laptop.", (5, "On time and very good with guests."), (5, "Clear brief and lunch was sorted.")),)),
    Gig("arjun", "Koramangala", "delivery", "Deliver 25 tiffins to offices", "Pick up at 12:00 from my kitchen, drop at 6 offices within 3 km.", 600, "fixed", 2, 12, 47, hires=(Hire("divya", "Have a scooter and an insulated bag.", (5, "Every box arrived hot. Will hire again."), (4, "Good directions, pickup was a bit late.")),)),
    Gig("farhan", "HSR Layout", "retail_staff", "Weekend barista help at a cafe", "Saturday rush: orders, billing, cleaning tables.", 250, "hour", 5, 10, 41, hires=(Hire("irfan", "Worked 2 years at a coffee chain.", (5, "Knew the machine already. Great help."), (5, "Friendly team, paid the same day.")),)),
    Gig("lakshmi", "Jayanagar", "dog_walking", "Evening walk for a senior beagle", "45-minute slow walk around the park.", 250, "fixed", 1, 18, 38, hires=(Hire("ananya", "I walk 3 dogs in Jayanagar already.", (4, "Gentle with our old boy. Sent photos."), (5, "Lovely family, sweet dog.")),)),
    Gig("deepa", "MG Road", "driving", "Airport drop and pickup in my car", "Drop at 6 am, pick up my parents at 9.", 900, "fixed", 4, 6, 34, hires=(Hire("manju", "Know the airport road well.", (5, "Smooth driver, very polite with my parents."), (5, "Car was ready and she paid at once.")),)),
    Gig("lakshmi", "Jayanagar", "tuition", "Science revision before class 9 exam", "Two hours on light and sound.", 500, "hour", 2, 16, 31, hires=(Hire("shalini", "Can bring practice papers.", (5, "My son finally likes physics."), (5, "Quiet room and a keen student.")),)),
    Gig("sneha", "Whitefield", "event_staff", "Ushers for a wedding reception", "Welcome guests, guide seating, help the caterers. Formal wear.", 1200, "day", 7, 15, 27, 2, hires=(Hire("ravi", "Did 10+ weddings, have formal wear.", (5, "Calm and polite all evening."), (4, "Long evening but well run.")), Hire("suresh", "Ex-hotel front desk, used to big crowds.", (5, "Very professional."), (4, "Well organised event.")))),
    Gig("ramesh", "Whitefield", "handyman", "Repair pump room wiring", "Two loose connections and a new switch.", 1200, "fixed", 3, 10, 25, hires=(Hire("ganesh", "Licensed electrician.", (5, "Neat work and gave a bill."), (5, "Knew exactly what was needed.")),)),
    Gig("anita", "Malleshwaram", "house_cleaning", "Festival cleaning of a 3BHK", "Fans, windows and kitchen shelves.", 1600, "fixed", 6, 9, 22, hires=(Hire("kamala", "I bring my own cloths and brushes.", (5, "The house shines."), (5, "Very respectful, gave me lunch.")),)),
    Gig("arjun", "Koramangala", "home_cook", "Help cook a 60-plate office order", "Chapatis, dal and two sabjis.", 1100, "day", 6, 7, 19, hires=(Hire("kamala", "Can handle bulk cooking.", (4, "Great taste, slightly slow on chapatis."), (5, "Good kitchen, everything ready.")),)),
    Gig("ramesh", "Whitefield", "security_guard", "Event security for the society sports day", "Watch two gates and the parking.", 1000, "day", 9, 8, 17, hires=(Hire("basava", "Did security at two marathons.", (5, "Alert the whole day."), (4, "Shade at the gate would help.")),)),
    Gig("ramesh", "Whitefield", "lifeguard", "Lifeguard for a weekend swim camp", "Two sessions, 15 children each.", 1500, "day", 6, 8, 15, hires=(Hire("joseph", "Certified, 5 years at a club.", (5, "Parents were very happy."), (5, "Clean pool, good safety gear.")),)),
    Gig("deepa", "MG Road", "photo_video", "Photos of the boutique's new window", "20 edited pictures for Instagram.", 2500, "fixed", 3, 16, 13, hires=(Hire("nandini", "Retail interiors are my thing.", (5, "Beautiful pictures, delivered early."), (5, "Clear idea of what she wanted.")),)),
    Gig("sanjay", "Koramangala", "movers_helper", "Shift office desks to the next floor", "12 desks and chairs, lift available.", 900, "day", 6, 10, 12, hires=(Hire("mahesh", "I bring belts and gloves.", (4, "Strong and careful."), (2, "Asked for extra work, then argued about pay. Call me on 9000032724, I will tell you."), paid=False),)),
    Gig("vikram", "Bellandur", "warehouse", "Year-end stock count", "Count and label 600 items with a scanner.", 850, "day", 8, 9, 10, 2, hires=(Hire("mahesh", "Did stock counts at a supermarket.", (5, "Accurate and fast."), (5, "Good team.")),)),
    Gig("anita", "Malleshwaram", "gardening", "Set up a terrace herb garden", "Ten planters and a drip line.", 1200, "fixed", 5, 8, 9, hires=(Hire("harish", "Have a drip line kit.", (5, "The tulsi is thriving."), (5, "Lovely terrace and filter coffee.")),)),
    Gig("sneha", "Whitefield", "catering", "Buffet service for a birthday lunch", "80 guests, three hours of service.", 850, "half_day", 5, 11, 8, 2, hires=(Hire("suresh", "Buffet service is my daily work.", (5, "Guests kept praising him."), (5, "On time payment.")), Hire("ravi", "Free on Sunday, have black trousers.", (4, "Good, arrived 10 minutes late."), (5, "Great food for the staff too.")))),
    Gig("sneha", "Whitefield", "decoration", "Balloon decoration for a first birthday", "Pastel theme, one arch and a photo corner.", 1800, "fixed", 4, 8, 7, hires=(Hire("irfan", "Did 15+ balloon arches.", (5, "The arch was the star of the party."), (4, "Material was a bit short.")),)),
    Gig("priya", "Indiranagar", "promoter", "Product sampling at a mall kiosk", "Offer samples of a new juice brand and count takers.", 1000, "day", 6, 11, 5, hires=(Hire("pooja", "Did sampling for two FMCG brands.", (5, "Energetic and honest with the counts."), (5, "Easy to work with.")),)),
    Gig("anita", "Malleshwaram", "senior_tech", "Set up a new phone and WhatsApp", "Move contacts and photos from the old phone.", 400, "hour", 2, 11, 4, hires=(Hire("asha", "Happy to explain twice, or ten times.", (5, "So patient with my mother."), (5, "Such a sweet family.")),)),
    Gig("arjun", "Koramangala", "office_help", "File a year of kitchen bills", "Sort by month and scan them.", 800, "fixed", 5, 10, 3, hires=(Hire("divya", "Did office filing for a CA.", (5, "Everything is easy to find now."), (5, "Best biryani I ever got at work."), paid=False),)),
    Gig("farhan", "HSR Layout", "other", "Test menu tasting and feedback", "Taste six drinks and fill in a form.", 400, "fixed", 1, 17, 2, hires=(Hire("ananya", "I love coffee and forms.", (4, "Useful, honest feedback."), None),)),
    # Finished yesterday; nobody has rated yet: shows the "rate" screen on both sides.
    Gig("priya", "Indiranagar", "event_staff", "Guest desk at a book launch", "Welcome 80 guests and manage the signing queue.", 900, "half_day", 4, 16, 1, 2, hires=(Hire("ravi", "Reader and event regular.", paid=False), Hire("suresh", "Used to guest desks.", paid=False))),
]  # fmt: skip
