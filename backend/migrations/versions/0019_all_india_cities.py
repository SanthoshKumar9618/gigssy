"""Gigssy is open across India (owner, 17 Dec 2026): cities in every state and union territory.

``kernel.cities`` gets ``lat`` / ``lng`` (city centre, about 1 km accurate). The app picks the
nearest city from the phone's location; the API labels each gig with the city nearest its pin.
Someone in a village gets the nearest city in this list. The gig feed doesn't use it: the feed is
by distance, so it already works anywhere.

Revision ID: 0019_all_india_cities
Revises: 0018_profile_address
Create Date: 2026-12-17
"""

from __future__ import annotations

from alembic import op

revision: str = "0019_all_india_cities"
down_revision: str | None = "0018_profile_address"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None

# (code, name, state or union territory, lat, lng)
CITIES: list[tuple[str, str, str, float, float]] = [
    ("BLR", "Bengaluru", "Karnataka", 12.9716, 77.5946),
    ("MYS", "Mysuru", "Karnataka", 12.2958, 76.6394),
    ("IXE", "Mangaluru", "Karnataka", 12.9141, 74.8560),
    ("HBX", "Hubballi-Dharwad", "Karnataka", 15.3647, 75.1240),
    ("IXG", "Belagavi", "Karnataka", 15.8497, 74.4977),
    ("GBI", "Kalaburagi", "Karnataka", 17.3297, 76.8343),
    ("DVG", "Davanagere", "Karnataka", 14.4644, 75.9218),
    ("BEP", "Ballari", "Karnataka", 15.1394, 76.9214),
    ("RQY", "Shivamogga", "Karnataka", 13.9299, 75.5681),
    ("MAA", "Chennai", "Tamil Nadu", 13.0827, 80.2707),
    ("CJB", "Coimbatore", "Tamil Nadu", 11.0168, 76.9558),
    ("IXM", "Madurai", "Tamil Nadu", 9.9252, 78.1198),
    ("TRZ", "Tiruchirappalli", "Tamil Nadu", 10.7905, 78.7047),
    ("SXV", "Salem", "Tamil Nadu", 11.6643, 78.1460),
    ("TEN", "Tirunelveli", "Tamil Nadu", 8.7139, 77.7567),
    ("TUP", "Tiruppur", "Tamil Nadu", 11.1085, 77.3411),
    ("VLR", "Vellore", "Tamil Nadu", 12.9165, 79.1325),
    ("TRV", "Thiruvananthapuram", "Kerala", 8.5241, 76.9366),
    ("COK", "Kochi", "Kerala", 9.9312, 76.2673),
    ("CCJ", "Kozhikode", "Kerala", 11.2588, 75.7804),
    ("TCR", "Thrissur", "Kerala", 10.5276, 76.2144),
    ("CNN", "Kannur", "Kerala", 11.8745, 75.3704),
    ("HYD", "Hyderabad", "Telangana", 17.3850, 78.4867),
    ("WGC", "Warangal", "Telangana", 17.9689, 79.5941),
    ("KRM", "Karimnagar", "Telangana", 18.4386, 79.1288),
    ("NZB", "Nizamabad", "Telangana", 18.6725, 78.0941),
    ("VTZ", "Visakhapatnam", "Andhra Pradesh", 17.6868, 83.2185),
    ("VGA", "Vijayawada", "Andhra Pradesh", 16.5062, 80.6480),
    ("AMV", "Amaravati", "Andhra Pradesh", 16.5730, 80.3575),
    ("TIR", "Tirupati", "Andhra Pradesh", 13.6288, 79.4192),
    ("KJB", "Kurnool", "Andhra Pradesh", 15.8281, 78.0373),
    ("NLR", "Nellore", "Andhra Pradesh", 14.4426, 79.9865),
    ("RJA", "Rajahmundry", "Andhra Pradesh", 17.0005, 81.8040),
    ("ATP", "Anantapur", "Andhra Pradesh", 14.6819, 77.6006),
    ("BOM", "Mumbai", "Maharashtra", 19.0760, 72.8777),
    ("PNQ", "Pune", "Maharashtra", 18.5204, 73.8567),
    ("NAG", "Nagpur", "Maharashtra", 21.1458, 79.0882),
    ("ISK", "Nashik", "Maharashtra", 19.9975, 73.7898),
    ("THN", "Thane", "Maharashtra", 19.2183, 72.9781),
    ("NVM", "Navi Mumbai", "Maharashtra", 19.0330, 73.0297),
    ("IXU", "Chhatrapati Sambhajinagar", "Maharashtra", 19.8762, 75.3433),
    ("SSE", "Solapur", "Maharashtra", 17.6599, 75.9064),
    ("KLH", "Kolhapur", "Maharashtra", 16.7050, 74.2433),
    ("AKD", "Amravati", "Maharashtra", 20.9374, 77.7796),
    ("NDC", "Nanded", "Maharashtra", 19.1383, 77.3210),
    ("GOI", "Panaji", "Goa", 15.4909, 73.8278),
    ("AMD", "Ahmedabad", "Gujarat", 23.0225, 72.5714),
    ("STV", "Surat", "Gujarat", 21.1702, 72.8311),
    ("BDQ", "Vadodara", "Gujarat", 22.3072, 73.1812),
    ("HSR", "Rajkot", "Gujarat", 22.3039, 70.8022),
    ("GNR", "Gandhinagar", "Gujarat", 23.2156, 72.6369),
    ("BHU", "Bhavnagar", "Gujarat", 21.7645, 72.1519),
    ("JGA", "Jamnagar", "Gujarat", 22.4707, 70.0577),
    ("BHJ", "Bhuj", "Gujarat", 23.2420, 69.6669),
    ("DMN", "Daman", "Dadra and Nagar Haveli and Daman and Diu", 20.3974, 72.8328),
    ("SLV", "Silvassa", "Dadra and Nagar Haveli and Daman and Diu", 20.2763, 73.0083),
    ("JAI", "Jaipur", "Rajasthan", 26.9124, 75.7873),
    ("JDH", "Jodhpur", "Rajasthan", 26.2389, 73.0243),
    ("UDR", "Udaipur", "Rajasthan", 24.5854, 73.7125),
    ("KTU", "Kota", "Rajasthan", 25.2138, 75.8648),
    ("AJM", "Ajmer", "Rajasthan", 26.4499, 74.6399),
    ("BKB", "Bikaner", "Rajasthan", 28.0229, 73.3119),
    ("JSA", "Jaisalmer", "Rajasthan", 26.9157, 70.9083),
    ("DEL", "New Delhi", "Delhi", 28.6139, 77.2090),
    ("GGN", "Gurugram", "Haryana", 28.4595, 77.0266),
    ("FBD", "Faridabad", "Haryana", 28.4089, 77.3178),
    ("PNP", "Panipat", "Haryana", 29.3909, 76.9635),
    ("UMB", "Ambala", "Haryana", 30.3782, 76.7767),
    ("HSS", "Hisar", "Haryana", 29.1492, 75.7217),
    ("ROK", "Rohtak", "Haryana", 28.8955, 76.6066),
    ("IXC", "Chandigarh", "Chandigarh", 30.7333, 76.7794),
    ("LUH", "Ludhiana", "Punjab", 30.9010, 75.8573),
    ("ATQ", "Amritsar", "Punjab", 31.6340, 74.8723),
    ("JUC", "Jalandhar", "Punjab", 31.3260, 75.5762),
    ("PTA", "Patiala", "Punjab", 30.3398, 76.3869),
    ("BUP", "Bathinda", "Punjab", 30.2110, 74.9455),
    ("SLI", "Shimla", "Himachal Pradesh", 31.1048, 77.1734),
    ("DHM", "Dharamshala", "Himachal Pradesh", 32.2190, 76.3234),
    ("SXR", "Srinagar", "Jammu and Kashmir", 34.0837, 74.7973),
    ("IXJ", "Jammu", "Jammu and Kashmir", 32.7266, 74.8570),
    ("IXL", "Leh", "Ladakh", 34.1526, 77.5771),
    ("DED", "Dehradun", "Uttarakhand", 30.3165, 78.0322),
    ("HRW", "Haridwar", "Uttarakhand", 29.9457, 78.1642),
    ("HDW", "Haldwani", "Uttarakhand", 29.2183, 79.5130),
    ("LKO", "Lucknow", "Uttar Pradesh", 26.8467, 80.9462),
    ("KNU", "Kanpur", "Uttar Pradesh", 26.4499, 80.3319),
    ("NOI", "Noida", "Uttar Pradesh", 28.5355, 77.3910),
    ("GZB", "Ghaziabad", "Uttar Pradesh", 28.6692, 77.4538),
    ("AGR", "Agra", "Uttar Pradesh", 27.1767, 78.0081),
    ("VNS", "Varanasi", "Uttar Pradesh", 25.3176, 82.9739),
    ("IXD", "Prayagraj", "Uttar Pradesh", 25.4358, 81.8463),
    ("MTC", "Meerut", "Uttar Pradesh", 28.9845, 77.7064),
    ("BEK", "Bareilly", "Uttar Pradesh", 28.3670, 79.4304),
    ("GOP", "Gorakhpur", "Uttar Pradesh", 26.7606, 83.3732),
    ("ALJ", "Aligarh", "Uttar Pradesh", 27.8974, 78.0880),
    ("JHS", "Jhansi", "Uttar Pradesh", 25.4484, 78.5685),
    ("BHO", "Bhopal", "Madhya Pradesh", 23.2599, 77.4126),
    ("IDR", "Indore", "Madhya Pradesh", 22.7196, 75.8577),
    ("GWL", "Gwalior", "Madhya Pradesh", 26.2183, 78.1828),
    ("JLR", "Jabalpur", "Madhya Pradesh", 23.1815, 79.9864),
    ("UJN", "Ujjain", "Madhya Pradesh", 23.1765, 75.7885),
    ("SGO", "Sagar", "Madhya Pradesh", 23.8388, 78.7378),
    ("RPR", "Raipur", "Chhattisgarh", 21.2514, 81.6296),
    ("PAB", "Bilaspur", "Chhattisgarh", 22.0797, 82.1409),
    ("JGB", "Jagdalpur", "Chhattisgarh", 19.0748, 82.0080),
    ("PAT", "Patna", "Bihar", 25.5941, 85.1376),
    ("GAY", "Gaya", "Bihar", 24.7914, 85.0002),
    ("MZU", "Muzaffarpur", "Bihar", 26.1209, 85.3647),
    ("BGP", "Bhagalpur", "Bihar", 25.2425, 86.9842),
    ("IXR", "Ranchi", "Jharkhand", 23.3441, 85.3096),
    ("IXW", "Jamshedpur", "Jharkhand", 22.8046, 86.2029),
    ("DBD", "Dhanbad", "Jharkhand", 23.7957, 86.4304),
    ("CCU", "Kolkata", "West Bengal", 22.5726, 88.3639),
    ("HWH", "Howrah", "West Bengal", 22.5958, 88.2636),
    ("IXB", "Siliguri", "West Bengal", 26.7271, 88.3953),
    ("RDP", "Durgapur", "West Bengal", 23.5204, 87.3119),
    ("ASN", "Asansol", "West Bengal", 23.6739, 86.9524),
    ("BBI", "Bhubaneswar", "Odisha", 20.2961, 85.8245),
    ("CTC", "Cuttack", "Odisha", 20.4625, 85.8830),
    ("RRK", "Rourkela", "Odisha", 22.2604, 84.8536),
    ("SBP", "Sambalpur", "Odisha", 21.4669, 83.9812),
    ("BAM", "Berhampur", "Odisha", 19.3150, 84.7941),
    ("GAU", "Guwahati", "Assam", 26.1445, 91.7362),
    ("DIB", "Dibrugarh", "Assam", 27.4728, 94.9120),
    ("IXS", "Silchar", "Assam", 24.8333, 92.7789),
    ("SHL", "Shillong", "Meghalaya", 25.5788, 91.8933),
    ("IMF", "Imphal", "Manipur", 24.8170, 93.9368),
    ("AJL", "Aizawl", "Mizoram", 23.7271, 92.7176),
    ("KOH", "Kohima", "Nagaland", 25.6751, 94.1086),
    ("DMU", "Dimapur", "Nagaland", 25.9091, 93.7266),
    ("IXA", "Agartala", "Tripura", 23.8315, 91.2868),
    ("HGI", "Itanagar", "Arunachal Pradesh", 27.0844, 93.6053),
    ("GTK", "Gangtok", "Sikkim", 27.3389, 88.6065),
    ("PNY", "Puducherry", "Puducherry", 11.9416, 79.8083),
    ("IXZ", "Sri Vijaya Puram (Port Blair)", "Andaman and Nicobar Islands", 11.6234, 92.7265),
    ("KVT", "Kavaratti", "Lakshadweep", 10.5669, 72.6420),
]


def upgrade() -> None:
    # Values come from the list above, never from input: safe to format into the SQL.
    rows = ",\n".join(
        f"('{code}', '{name}', '{state}', true, {lat}, {lng})"
        for code, name, state, lat, lng in CITIES
    )
    op.execute(
        "ALTER TABLE kernel.cities ADD COLUMN lat double precision, ADD COLUMN lng double precision"
    )
    op.execute(
        "INSERT INTO kernel.cities (code, name, state, is_live, lat, lng) "
        f"VALUES {rows} ON CONFLICT (code) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng"
    )
    op.execute(
        "ALTER TABLE kernel.cities "
        "ALTER COLUMN lat SET NOT NULL, ALTER COLUMN lng SET NOT NULL, "
        "ADD CONSTRAINT cities_lat_check CHECK (lat BETWEEN -90 AND 90), "
        "ADD CONSTRAINT cities_lng_check CHECK (lng BETWEEN -180 AND 180)"
    )


def downgrade() -> None:
    # Cities that people or gigs already use must stay (foreign keys): they are only closed.
    op.execute("ALTER TABLE kernel.cities DROP COLUMN IF EXISTS lat, DROP COLUMN IF EXISTS lng")
    op.execute("UPDATE kernel.cities SET is_live = false WHERE code <> 'BLR'")
    op.execute(
        "DELETE FROM kernel.cities c WHERE c.code <> 'BLR' "
        "AND NOT EXISTS (SELECT 1 FROM identity.users u WHERE u.home_city_code = c.code) "
        "AND NOT EXISTS (SELECT 1 FROM jobs.jobs j WHERE j.city_code = c.code)"
    )
