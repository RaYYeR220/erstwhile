"""Fictional people, places and identifiers with Indian conventions.

Every organisation in the corpus is invented. Identifier formats (IFSC, PAN,
GSTIN, UAN) follow the real structure so documents look plausible, but the
issuer codes are made up.
"""

from __future__ import annotations

import random
import string
from dataclasses import dataclass

FIRST_NAMES = (
    "Aarav Priya Rohan Ananya Vikram Sneha Karan Meera Arjun Kavya Rahul Divya Siddharth "
    "Pooja Nikhil Ishita Aditya Neha Manish Shreya Harsh Tanvi Yash Ritu Deepak Lakshmi "
    "Suresh Fatima Imran Gurpreet Harpreet Joseph Ancy Tenzin Bhavna Farhan Nandini Pranav "
    "Swati Abhishek Revathi Sandeep Ayesha Kunal Geeta Varun Sunita Mohit Anjali Tarun"
).split()

SURNAMES = (
    "Sharma Verma Iyer Nair Reddy Patel Shah Mehta Gupta Singh Kaur Das Banerjee Mukherjee "
    "Rao Pillai Menon Khan Ansari Joshi Kulkarni Deshpande Chauhan Meena Yadav Bhat Hegde "
    "Naidu Ghosh Bose Saxena Tiwari Mishra Pandey Agarwal Kapoor Malhotra Sethi Thakur Rathore"
).split()

STREETS = (
    "Shastri Nagar", "Gandhi Path", "Civil Lines", "Station Road", "MG Road", "Nehru Colony",
    "Lake View Road", "Temple Street", "Model Town", "Sector 14", "Rajendra Nagar", "Park Avenue",
    "Ashok Vihar", "Hill Road", "Canal Road", "Market Street",
)


@dataclass(frozen=True)
class City:
    name: str
    state: str
    state_code: str
    pin_prefix: str


CITIES = (
    City("Jaipur", "Rajasthan", "08", "302"),
    City("Jodhpur", "Rajasthan", "08", "342"),
    City("Pune", "Maharashtra", "27", "411"),
    City("Nagpur", "Maharashtra", "27", "440"),
    City("Bengaluru", "Karnataka", "29", "560"),
    City("Mysuru", "Karnataka", "29", "570"),
    City("Chennai", "Tamil Nadu", "33", "600"),
    City("Coimbatore", "Tamil Nadu", "33", "641"),
    City("Kochi", "Kerala", "32", "682"),
    City("Hyderabad", "Telangana", "36", "500"),
    City("Bhopal", "Madhya Pradesh", "23", "462"),
    City("Jabalpur", "Madhya Pradesh", "23", "482"),
    City("Lucknow", "Uttar Pradesh", "09", "226"),
    City("Patna", "Bihar", "10", "800"),
    City("Ahmedabad", "Gujarat", "24", "380"),
    City("Guwahati", "Assam", "18", "781"),
    City("Kolkata", "West Bengal", "19", "700"),
    City("Bhubaneswar", "Odisha", "21", "751"),
)


@dataclass(frozen=True)
class Person:
    first: str
    last: str
    address: tuple[str, ...]
    city: City

    @property
    def name(self) -> str:
        return f"{self.first} {self.last}"


def random_city(rng: random.Random) -> City:
    return rng.choice(CITIES)


def random_address(rng: random.Random, city: City) -> tuple[str, ...]:
    house = rng.choice(("House No.", "Flat", "Plot", "H.No.", "Door No."))
    return (
        f"{house} {rng.randint(2, 480)}, {rng.choice(STREETS)}",
        f"{city.name}, {city.state} {city.pin_prefix}{rng.randint(1, 99):03d}",
    )


def random_person(rng: random.Random, city: City | None = None) -> Person:
    city = city or random_city(rng)
    return Person(rng.choice(FIRST_NAMES), rng.choice(SURNAMES), random_address(rng, city), city)


def pan(rng: random.Random, holder_type: str = "P", surname: str = "X") -> str:
    letters = "".join(rng.choice(string.ascii_uppercase) for _ in range(3))
    return f"{letters}{holder_type}{surname[0].upper()}{rng.randint(1000, 9999)}{rng.choice(string.ascii_uppercase)}"


_GSTIN_ALPHABET = string.digits + string.ascii_uppercase


def gstin(rng: random.Random, state_code: str, company: str) -> str:
    body = f"{state_code}{pan(rng, 'C', company)}{rng.randint(1, 9)}Z"
    total = 0
    for index, char in enumerate(body):
        value = _GSTIN_ALPHABET.index(char) * (2 if index % 2 else 1)
        total += value // 36 + value % 36
    check = _GSTIN_ALPHABET[(36 - total % 36) % 36]
    return body + check


def ifsc(rng: random.Random, bank_code: str) -> str:
    return f"{bank_code}0{rng.randint(0, 999999):06d}"


def account_number(rng: random.Random, length: int) -> str:
    return str(rng.randint(1, 9)) + "".join(str(rng.randint(0, 9)) for _ in range(length - 1))


def uan(rng: random.Random) -> str:
    return "10" + "".join(str(rng.randint(0, 9)) for _ in range(10))
