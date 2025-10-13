
const express = require("express");
const cors = require("cors");
require("dotenv").config();
const admin = require("firebase-admin");
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
const stripe = require('stripe')(process.env.PAYMENT_GATEWAY_KEY);


//firebase sdk
const serviceAccount = require("./nexus-express-firebase-admin.json");

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});
////////////


const uri = `mongodb+srv://${process.env.DB_user}:${process.env.DB_PASS}@cluster0.ht5sdry.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

async function run() {
    try {
        // Connect the client to the server	(optional starting in v4.7)
        await client.connect();


        const db = client.db("Nexus_Express");
        const parcelsCollection = db.collection("parcels");
        const paymentInfoCollection = db.collection("payments")
        const usersCollection = db.collection("users");
        const ridersCollection = db.collection("riders");
        const riderPaymentCollection = db.collection("riderPayments");
        const trackingCollection = db.collection("tracking");


        //custom middlewares
        const verifyFBToken = async (req, res, next) => {
            const authHeader = req.headers.authorization;
            if (!authHeader) {
                return res.status(401).send({ message: "Unauthorized Access" });
            }

            const token = authHeader.split(' ')[1];
            if (!token) {
                return res.status(401).send({ message: "Unauthorized Access" });
            }

            try {
                const decodedToken = await admin.auth().verifyIdToken(token);
                req.decoded = decodedToken; // contains email, uid, etc.
                next();
            } catch (err) {
                console.error("Token verification failed:", err);
                return res.status(403).send({ message: "Forbidden Access" });
            }
        };
        //
        const verifyAdmin = async (req, res, next) => {
            try {

                const decodedEmail = req.decoded?.email;

                if (!decodedEmail) {
                    return res.status(401).send({ message: "Unauthorized Access" });
                }


                const user = await usersCollection.findOne({ email: decodedEmail });

                if (!user) {
                    return res.status(404).send({ message: "User not found" });
                }

                if (user.role !== "admin") {
                    return res.status(403).send({ message: "Forbidden Access: Admins only" });
                }


                next();
            } catch (error) {
                console.error("verifyAdmin error:", error);
                return res.status(500).send({ message: "Internal Server Error" });
            }
        };
        const verifyRider = async (req, res, next) => {
            try {

                const decodedEmail = req.decoded?.email;

                if (!decodedEmail) {
                    return res.status(401).send({ message: "Unauthorized Access" });
                }


                const user = await usersCollection.findOne({ email: decodedEmail });

                if (!user) {
                    return res.status(404).send({ message: "User not found" });
                }

                if (user.role !== "rider") {
                    return res.status(403).send({ message: "Forbidden Access: Riders only" });
                }


                next();
            } catch (error) {
                console.error("verifyRider error:", error);
                return res.status(500).send({ message: "Internal Server Error" });
            }
        };


        //////////////////////////////////////////DashBoard + Aggregation////////////////////////////////
        // ✅ Admin Dashboard Analytics API
        app.get('/admin/stats', verifyFBToken, verifyAdmin, async (req, res) => {
            try {
                // Parcel summary by status
                const parcelSummary = await parcelsCollection.aggregate([
                    {
                        $group: {
                            _id: "$delivery_status",
                            count: { $sum: 1 }
                        }
                    }
                ]).toArray().catch(() => []);

                // Total earnings and transactions
                const paymentSummary = await paymentInfoCollection.aggregate([
                    {
                        $group: {
                            _id: null,
                            totalEarnings: { $sum: "$amount" },
                            totalTransactions: { $sum: 1 }
                        }
                    }
                ]).toArray();

                // Top 5 sender regions
                const topRegions = await parcelsCollection.aggregate([
                    {
                        $group: {
                            _id: "$sender_region",
                            count: { $sum: 1 }
                        }
                    },
                    { $sort: { count: -1 } },
                    { $limit: 5 }
                ]).toArray().catch(() => []);

                // Rider performance - delivered parcel count
                const riderPerformance = await parcelsCollection.aggregate([
                    { $match: { delivery_status: "Delivered" } },
                    {
                        $group: {
                            _id: "$rider_email",
                            delivered: { $sum: 1 }
                        }
                    },
                    { $sort: { delivered: -1 } },
                    { $limit: 10 }
                ]).toArray().catch(() => []);

                // Pending / Assigned / Accepted parcels
                const pendingAssignedAccepted = await parcelsCollection.aggregate([
                    { $match: { delivery_status: { $in: ["Pending", "Assigned", "Accepted"] } } },
                    { $group: { _id: "$delivery_status", count: { $sum: 1 } } }
                ]).toArray().catch(() => []);

                res.send({
                    parcelSummary,
                    paymentSummary: paymentSummary[0] || { totalEarnings: 0, totalTransactions: 0 },
                    topRegions,
                    riderPerformance,
                    pendingAssignedAccepted
                });
            } catch (error) {
                console.error("Admin stats error:", error);
                res.status(500).send({
                    parcelSummary: [],
                    paymentSummary: { totalEarnings: 0, totalTransactions: 0 },
                    topRegions: [],
                    riderPerformance: [],
                    pendingAssignedAccepted: [],
                    message: "Error fetching admin stats"
                });
            }
        });


        ////////////////////////////Rider///////////////////////////////////

        // ✅ Rider Dashboard Analytics API
        app.get('/rider/stats/:email', verifyFBToken, verifyRider, async (req, res) => {
            const { email } = req.params;

            try {
                if (req.decoded.email !== email) {
                    return res.status(403).send({ message: "Forbidden: You can only access your own stats" });
                }

                // Parcel stats by status
                const parcelStats = await parcelsCollection.aggregate([
                    { $match: { rider_email: email } },
                    { $group: { _id: "$delivery_status", count: { $sum: 1 } } }
                ]).toArray().catch(() => []);

                // Total earnings
                const earnings = await riderPaymentCollection.aggregate([
                    { $match: { rider_email: email } },
                    { $group: { _id: null, totalEarned: { $sum: "$amount" } } }
                ]).toArray();

                // Daily earnings
                const dailyEarnings = await riderPaymentCollection.aggregate([
                    { $match: { rider_email: email } },
                    { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$earned_at" } }, amount: { $sum: "$amount" } } },
                    { $sort: { _id: 1 } }
                ]).toArray().catch(() => []);

                res.send({
                    parcelStats,
                    totalEarned: earnings[0]?.totalEarned || 0,
                    dailyEarnings
                });
            } catch (error) {
                console.error("Rider stats error:", error);
                res.status(500).send({
                    parcelStats: [],
                    totalEarned: 0,
                    dailyEarnings: [],
                    message: "Error fetching rider stats"
                });
            }
        });








        ///user

        app.post("/nexus/users", async (req, res) => {
            try {
                const { name, email, imageUrl, role } = req.body;

                if (!email) {
                    return res.status(400).json({ message: "Email is required" });
                }

                const now = new Date();

                // Upsert: if user exists, update lastLogin; if not, create new user
                const result = await usersCollection.updateOne(
                    { email }, // filter
                    {
                        $set: {
                            name,
                            imageUrl,
                            role: role || "user",
                            lastLogin: now
                        },
                        $setOnInsert: { createdAt: now }
                    },
                    { upsert: true }
                );

                if (result.upsertedCount > 0) {
                    // New user inserted
                    res.status(201).json({
                        message: "User created successfully",
                        userId: result.upsertedId._id,
                    });
                } else {
                    // User existed, just updated lastLogin
                    res.status(200).json({
                        message: "User already exists, last login updated",
                    });
                }

            } catch (err) {
                console.error("❌ Error saving user:", err);
                res.status(500).json({ message: "Server error", error: err.message });
            }
        });






        // POST API for parcels
        app.post("/nexus/api/parcels", async (req, res) => {
            try {
                const parcel = req.body;

                // 1️⃣ Insert the parcel
                const result = await parcelsCollection.insertOne(parcel);

                // 2️⃣ Create a tracking record automatically
                await trackingCollection.insertOne({
                    trackingNumber: parcel.tracking,
                    status: "Processing",
                    steps: [
                        {
                            step: "Parcel Created",
                            timestamp: new Date(),
                            location: parcel.sender_district,
                            description: "Parcel registered in the system.",
                        },
                    ],
                });

                // 3️⃣ Respond to client
                res.status(201).json({
                    message: "Parcel and tracking created successfully",
                    parcelId: result.insertedId,
                });
            } catch (err) {
                console.error(err);
                res.status(500).json({ error: "Failed to save parcel" });
            }
        });




        app.get('/parcels', verifyFBToken, async (req, res) => {
            try {
                const { email, payment_status, delivery_status } = req.query;
                const userEmail = req.decoded.email;

                let query = {};

                // Case 1: If email is sent as query (from MyParcels)
                if (email) {
                    // Optional: you can validate that the email matches the token email
                    if (email !== userEmail) {
                        return res.status(403).send({ message: "Forbidden" });
                    }
                    query.email = email;
                }
                // Case 2: AssignRider query
                else if (payment_status && delivery_status) {
                    query.payment_status = payment_status;
                    query.delivery_status = delivery_status;
                }
                // If no valid query params sent
                else {
                    return res.status(400).send({ message: "Invalid query parameters" });
                }

                const parcels = await parcelsCollection
                    .find(query)
                    .sort({ date: -1 })
                    .toArray();

                res.send(parcels);
            } catch (error) {
                console.error('Failed to get parcels:', error);
                res.status(500).send({ message: "Failed to get parcels" });
            }
        });




        app.get('/parcel/:parcelId', verifyFBToken, async (req, res) => {
            try {
                const { parcelId } = req.params;

                const result = await parcelsCollection.findOne({ _id: new ObjectId(parcelId) });

                if (!result) {
                    return res.status(404).send({ message: 'Parcel not found' });
                }

                res.send(result);
            } catch (error) {
                console.error('Error fetching parcel:', error);
                res.status(500).send({ message: 'Server error' });
            }
        });



        app.post('/payments', verifyFBToken, async (req, res) => {
            try {
                const { user, parcelId, amount, paymentIntentId, paymentStatus } = req.body;

                if (!paymentIntentId || !parcelId || !amount) {
                    return res.status(400).json({ message: "Missing required fields" });
                }

                // ✅ 1. Save payment record
                const paymentDoc = {
                    user,
                    parcelId: new ObjectId(parcelId),
                    amount,
                    paymentIntentId,
                    paymentStatus,
                    createdAt: new Date(),
                };
                const paymentResult = await paymentInfoCollection.insertOne(paymentDoc);

                // ✅ 2. Update parcel payment_status
                const parcelUpdate = await parcelsCollection.updateOne(
                    { _id: new ObjectId(parcelId) },
                    { $set: { payment_status: "paid" } }
                );

                // ✅ 3. Get parcel info to access tracking number
                const parcel = await parcelsCollection.findOne({ _id: new ObjectId(parcelId) });
                if (parcel?.tracking) {
                    // ✅ 4. Update trackingCollection
                    await trackingCollection.updateOne(
                        { trackingNumber: parcel.tracking },
                        {
                            $push: {
                                steps: {
                                    step: "Payment Completed",
                                    timestamp: new Date(),
                                    location: parcel.sender_district || "Online",
                                    description: `Payment of $${amount} received successfully.`,
                                },
                            },
                            $set: { status: "Paid" },
                        }
                    );
                }

                res.json({
                    message: "Payment info stored, parcel & tracking updated successfully",
                    paymentId: paymentResult.insertedId,
                    parcelUpdated: parcelUpdate.modifiedCount > 0,
                });
            } catch (error) {
                console.error("❌ Error saving payment info:", error);
                res.status(500).json({ message: "Server error", error: error.message });
            }
        });


        ///////////////////payment history get 

        app.get('/paymentHistory', verifyFBToken, async (req, res) => {
            try {
                const { email } = req.query;

                if (!email) {
                    return res.status(400).json({ message: "Email query parameter is required" });
                }

                if (req.decoded.email !== email) {
                    return res.status(403).send({ message: 'forbidden access' })
                }

                // Fetch payments for this email, latest first
                const payments = await paymentInfoCollection
                    .find({ "user.email": email })
                    .sort({ createdAt: -1 })
                    .toArray();

                res.status(200).json(payments);
            } catch (error) {
                console.error("❌ Error fetching payments:", error);
                res.status(500).json({ message: "Server error", error: error.message });
            }
        });




        // adding riders
        app.post("/nexus/api/riders", async (req, res) => {
            try {
                const rider = req.body;


                const result = await ridersCollection.insertOne(rider);

                res.status(201).json({
                    message: "Rider application submitted successfully",
                    riderId: result.insertedId,
                });
            } catch (err) {
                console.error("Error saving rider:", err);
                res.status(500).json({ error: "Failed to save rider" });
            }
        });


        // ✅ Get all pending riders
        app.get("/nexus/api/riders/pending", verifyFBToken, verifyAdmin, async (req, res) => {
            try {
                const pendingRiders = await ridersCollection
                    .find({ status: "Pending" })
                    .sort({ appliedAt: -1 })
                    .toArray();

                res.status(200).json(pendingRiders);
            } catch (err) {
                console.error("Failed to fetch pending riders:", err);
                res.status(500).json({ error: "Failed to fetch pending riders" });
            }
        });


        // ✅ Update rider status (Accept or Reject)
        app.patch("/nexus/api/riders/:id", verifyFBToken, verifyAdmin, async (req, res) => {
            try {
                const { id } = req.params;
                const { status } = req.body;
                const { rider_email } = req.body;
                if (!["Active", "Rejected"].includes(status)) {
                    return res.status(400).json({ error: "Invalid status" });
                }


                const result = await ridersCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: { status } }
                );

                const roleResult = await usersCollection.updateOne(
                    {
                        email: rider_email
                    },
                    {
                        $set: {
                            role: "rider"
                        }
                    }
                )

                if (result.modifiedCount === 0) {
                    return res.status(404).json({ error: "Rider not found" });
                }

                res.json({ message: `Rider status updated to ${status}` });
            } catch (err) {
                console.error("Error updating rider:", err);
                res.status(500).json({ error: "Failed to update rider" });
            }
        });

        // GET all active riders
        app.get("/nexus/api/riders/active", async (req, res) => {
            try {
                const activeRiders = await ridersCollection
                    .find({ status: "Active" })
                    .sort({ appliedAt: -1 })
                    .toArray();

                res.status(200).json(activeRiders);
            } catch (err) {
                console.error("Failed to fetch active riders:", err);
                res.status(500).json({ error: "Failed to fetch active riders" });
            }
        });

        // rider pending parcels
        // GET /parcels/pending?rider_email=email@example.com
        app.get("/parcels/pending", verifyFBToken, verifyRider, async (req, res) => {
            try {
                const { rider_email } = req.query;

                if (!rider_email) {
                    return res.status(400).json({ message: "Rider email required" });
                }

                const parcels = await parcelsCollection
                    .find({
                        rider_email: rider_email,
                        delivery_status: { $in: ["In-Transit", "Rider-assign"] },
                    })
                    .sort({ assigned_at: -1 })
                    .toArray();

                res.status(200).json(parcels);
            } catch (error) {
                console.error("Error fetching pending deliveries:", error);
                res.status(500).json({ message: "Failed to fetch pending deliveries" });
            }
        });




        app.put("/parcels/update-status/:id", verifyFBToken, verifyRider, async (req, res) => {
            try {
                const { id } = req.params;
                const { newStatus, Amount } = req.body;

                const currentParcel = await parcelsCollection.findOne({ _id: new ObjectId(id) });
                if (!currentParcel) return res.status(404).json({ message: "Parcel not found" });

                const result = await parcelsCollection.findOneAndUpdate(
                    { _id: new ObjectId(id) },
                    { $set: { delivery_status: newStatus, delivered_at: new Date().toISOString() } },
                    { returnDocument: "after" }
                );

                // Push step into trackingCollection
                if (currentParcel.tracking) {
                    await trackingCollection.updateOne(
                        { trackingNumber: currentParcel.tracking },
                        {
                            $push: {
                                steps: {
                                    step: newStatus === "In-Transit" ? "Parcel Accepted by Rider" : "Parcel Delivered",
                                    timestamp: new Date(),
                                    location: newStatus === "In-Transit" ? currentParcel.sender_district : currentParcel.receiver_district,
                                    description: newStatus === "In-Transit" ? "Rider accepted the parcel." : "Parcel delivered successfully."
                                },
                            },
                            $set: { status: newStatus === "Delivered" ? "Delivered" : "In-Transit" },
                        }
                    );
                }

                // Create rider payment if delivered
                if (newStatus === "Delivered") {
                    const riderEarnings = Amount * 0.30;
                    await riderPaymentCollection.insertOne({
                        rider_email: currentParcel.rider_email,
                        amount: riderEarnings,
                        parcel_id: id,
                        earned_at: new Date().toISOString(),
                        status: "pending",
                    });
                }

                res.status(200).json(result.value);
            } catch (error) {
                console.error("❌ Error updating parcel:", error);
                res.status(500).json({ message: "Failed to update parcel status" });
            }
        });



        // Update rider status
        app.put("/riders/update-status", verifyFBToken, verifyRider, async (req, res) => {
            try {
                const { rider_email, newStatus } = req.body;

                const result = await ridersCollection.findOneAndUpdate(
                    { email: rider_email },
                    { $set: { current_status: newStatus } },
                    { returnDocument: "after" }
                );

                if (!result.value) {
                    return res.status(404).json({ message: "Rider not found" });
                }

                res.status(200).json(result.value);
            } catch (error) {
                res.status(500).json({ message: "Failed to update rider status" });
            }
        });


        // Get parcel tracking info by parcel ID
        app.get("/parcels/tracking/:parcelId", verifyFBToken, async (req, res) => {
            try {
                const { parcelId } = req.params;

                // Find parcel by ID
                const parcel = await parcelsCollection.findOne({ _id: new ObjectId(parcelId) });
                if (!parcel) return res.status(404).json({ message: "Parcel not found" });

                // Get tracking info
                const tracking = await trackingCollection.findOne({ trackingNumber: parcel.tracking });

                res.status(200).json(tracking || { trackingNumber: parcel.tracking, steps: [] });
            } catch (error) {
                console.error("❌ Error fetching parcel tracking:", error);
                res.status(500).json({ message: "Failed to fetch tracking info" });
            }
        });




        // Get pending payments for rider
        app.get("/riders/pending-payments", verifyFBToken, verifyRider, async (req, res) => {
            try {
                const { rider_email } = req.query;

                const pendingPayments = await riderPaymentCollection.find({
                    rider_email: rider_email,
                    status: "pending"
                }).sort({ earned_at: -1 }).toArray();

                res.status(200).json(pendingPayments);
            } catch (error) {
                res.status(500).json({ message: "Failed to fetch pending payments" });
            }
        });
        // Get completed parcels for rider
        app.get("/parcels/completed", verifyFBToken, verifyRider, async (req, res) => {
            try {
                const { rider_email } = req.query;

                // Step 1: Find all parcel_ids from riderPaymentCollection for this rider with status paid
                const paymentRecords = await riderPaymentCollection.find({
                    rider_email: rider_email,
                    status: "paid"
                }).toArray();

                // Extract parcel IDs
                const parcelIds = paymentRecords.map(payment => payment.parcel_id);

                // If no paid payments found, return empty array
                if (parcelIds.length === 0) {
                    return res.status(200).json([]);
                }

                // Step 2: Find all parcels with these IDs
                const completedParcels = await parcelsCollection.find({
                    _id: { $in: parcelIds.map(id => new ObjectId(id)) }
                }).sort({ delivered_at: -1 }).toArray();

                // Step 3: Combine parcel data with payment data
                const parcelsWithPayment = completedParcels.map(parcel => {
                    const paymentInfo = paymentRecords.find(payment => payment.parcel_id === parcel._id.toString());
                    return {
                        ...parcel,
                        payment_amount: paymentInfo?.amount || 0,
                        cashout_amount: paymentInfo?.cashout_amount || 0,
                        cashed_out_at: paymentInfo?.cashed_out_at || null
                    };
                });

                res.status(200).json(parcelsWithPayment);
            } catch (error) {
                console.error("Error fetching completed parcels:", error);
                res.status(500).json({ message: "Failed to fetch completed parcels" });
            }
        });


        app.get("/riders/earnings-analysis", verifyFBToken, verifyRider, async (req, res) => {
            try {
                const { rider_email } = req.query;
                const today = new Date();
                const startOfToday = new Date(today.setHours(0, 0, 0, 0));
                const startOfWeek = new Date(today.setDate(today.getDate() - today.getDay()));
                const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);

                // Get all payments for this rider
                const allPayments = await riderPaymentCollection.find({
                    rider_email: rider_email
                }).toArray();

                // Get parcel stats
                const completedParcels = await parcelsCollection.countDocuments({
                    rider_email: rider_email,
                    delivery_status: "Delivered"
                });

                const pendingParcels = await parcelsCollection.countDocuments({
                    rider_email: rider_email,
                    delivery_status: { $in: ["Rider-assign", "In-Transit"] }
                });

                // Calculate earnings
                const today_earning = allPayments
                    .filter(p => new Date(p.earned_at) >= startOfToday && p.status === "paid")
                    .reduce((sum, p) => sum + p.amount, 0);
                const week_earning = allPayments
                    .filter(p => new Date(p.earned_at) >= startOfWeek && p.status === "paid")
                    .reduce((sum, p) => sum + p.amount, 0);

                const month_earning = allPayments
                    .filter(p => new Date(p.earned_at) >= startOfMonth && p.status === "paid")
                    .reduce((sum, p) => sum + p.amount, 0);

                const total_earning = allPayments
                    .filter(p => p.status === "paid")
                    .reduce((sum, p) => sum + p.amount, 0);

                const pending_amount = allPayments
                    .filter(p => p.status === "pending")
                    .reduce((sum, p) => sum + p.amount, 0);

                const total_cashout = allPayments
                    .filter(p => p.status === "paid")
                    .reduce((sum, p) => sum + (p.cashout_amount || p.amount), 0);

                // Last 7 days trend
                const earnings_trend = [];
                for (let i = 6; i >= 0; i--) {
                    const date = new Date();
                    date.setDate(date.getDate() - i);
                    const dateStr = date.toISOString().split('T')[0];

                    const dayEarning = allPayments
                        .filter(p => p.earned_at.includes(dateStr) && p.status === "paid")
                        .reduce((sum, p) => sum + p.amount, 0);

                    earnings_trend.push({
                        date: date.toLocaleDateString('en-US', { weekday: 'short' }),
                        amount: dayEarning
                    });
                }

                // Recent cashouts (last 5)
                const recent_cashouts = allPayments
                    .filter(p => p.status === "paid" && p.cashed_out_at)
                    .sort((a, b) => new Date(b.cashed_out_at) - new Date(a.cashed_out_at))
                    .slice(0, 5)
                    .map(p => ({
                        amount: p.cashout_amount || p.amount,
                        date: new Date(p.cashed_out_at).toLocaleDateString()
                    }));

                res.status(200).json({
                    today_earning,
                    week_earning,
                    month_earning,
                    total_earning,
                    pending_amount,
                    total_cashout,
                    completed_deliveries: completedParcels,
                    pending_deliveries: pendingParcels,
                    earnings_trend,
                    recent_cashouts
                });

            } catch (error) {
                console.error("Earnings analysis error:", error);
                res.status(500).json({ message: "Failed to analyze earnings" });
            }
        });

        // Cashout API
        app.put("/riders/cashout", verifyFBToken, verifyRider, async (req, res) => {
            try {
                const { rider_email, cashout_amount, parcel_id } = req.body;

                // Update the specific payment record
                const result = await riderPaymentCollection.findOneAndUpdate(
                    {
                        rider_email: rider_email,
                        parcel_id: parcel_id,
                        status: "pending"
                    },
                    {
                        $set: {
                            status: "paid",
                            cashout_amount: cashout_amount,
                            cashed_out_at: new Date().toISOString()
                        }
                    },
                    { returnDocument: "after" }
                );

                if (!result.value) {
                    return res.status(404).json({ message: "Pending payment not found" });
                }

                res.status(200).json({
                    message: "Cashout successful",
                    payment: result.value
                });

            } catch (error) {
                res.status(500).json({ message: "Cashout failed" });
            }
        });




        // GET /riders?district=DistrictName
        app.get('/riders', verifyFBToken, verifyAdmin, async (req, res) => {
            try {
                const { district } = req.query;
                if (!district) {
                    return res.status(400).json({ message: "District query required" });
                }

                const riders = await ridersCollection
                    .find({
                        district: district,
                        status: "Active",
                        current_status: "available"
                    })
                    .sort({ name: 1 })
                    .toArray();

                res.json(riders);
            } catch (error) {
                console.error('Failed to get riders:', error);
                res.status(500).json({ message: 'Failed to get riders' });
            }
        });




        // PUT /parcels/assign/:parcelId
        app.put('/parcels/assign/:parcelId', verifyFBToken, verifyAdmin, async (req, res) => {
            try {
                const { parcelId } = req.params;
                const { deliveryman_id, rider_email } = req.body;

                if (!deliveryman_id || !parcelId) {
                    return res.status(400).json({ message: "Deliveryman ID and Parcel ID required" });
                }

                // 1️⃣ Update parcel: add deliveryman_id & change delivery_status
                const parcelUpdate = await parcelsCollection.updateOne(
                    { _id: new ObjectId(parcelId) },
                    {
                        $set: {
                            deliveryman_id: new ObjectId(deliveryman_id),
                            delivery_status: "Rider-assign",
                            assigned_at: new Date(),
                            rider_email
                        }
                    }
                );

                if (parcelUpdate.matchedCount === 0) {
                    return res.status(404).json({ message: "Parcel not found" });
                }

                // 2️⃣ Update rider status
                await ridersCollection.updateOne(
                    { _id: new ObjectId(deliveryman_id) },
                    { $set: { current_status: 'in-delivery' } }
                );

                // 3️⃣ Push step into trackingCollection
                const parcel = await parcelsCollection.findOne({ _id: new ObjectId(parcelId) });
                if (parcel?.tracking) {
                    await trackingCollection.updateOne(
                        { trackingNumber: parcel.tracking },
                        {
                            $push: {
                                steps: {
                                    step: "Rider Assigned",
                                    timestamp: new Date(),
                                    location: parcel.sender_district || "Warehouse",
                                    description: `Rider (${rider_email}) has been assigned to the parcel.`
                                }
                            },
                            $set: { status: "Rider Assigned" }
                        }
                    );
                }

                res.json({ message: "Rider assigned and tracking updated successfully" });
            } catch (error) {
                console.error("Failed to assign rider:", error);
                res.status(500).json({ message: "Failed to assign rider", error: error.message });
            }
        });


        ///////Admin ///////////////////


        app.get('/nexus/api/users/search', verifyFBToken, verifyAdmin, async (req, res) => {
            try {
                const { email } = req.query;
                if (!email) return res.status(400).json({ error: "Email query required" });

                const users = await usersCollection
                    .find({ email: { $regex: email, $options: "i" } })
                    .project({ name: 1, email: 1, role: 1 })
                    .limit(10)
                    .toArray();

                res.status(200).json(users);
            } catch (err) {
                console.error("Failed to search users:", err);
                res.status(500).json({ error: "Failed to search users" });
            }
        });

        // make admin or remove admin
        app.patch('/nexus/api/users/:id/role', verifyFBToken, verifyAdmin, async (req, res) => {
            try {
                const { id } = req.params;
                const { role } = req.body;

                if (!['admin', 'user'].includes(role)) {
                    return res.status(400).json({ error: "Invalid role" });
                }

                const result = await usersCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: { role } }
                );

                if (result.modifiedCount === 0) {
                    return res.status(404).json({ error: "User not found" });
                }

                res.json({ message: `User role updated to ${role}` });
            } catch (err) {
                console.error("Failed to update role:", err);
                res.status(500).json({ error: "Failed to update user role" });
            }
        });

        ///////////////////////getting user role
        app.get("/nexus/api/users/role", async (req, res) => {
            try {
                const { email } = req.query;
                if (!email) {
                    return res.status(400).json({ error: "Email is required" });
                }

                const user = await usersCollection.findOne({ email });
                if (!user) {
                    return res.status(404).json({ error: "User not found" });
                }

                res.json({ role: user.role || "user" }); // default to "user"
            } catch (error) {
                console.error(error);
                res.status(500).json({ error: "Failed to fetch user role" });
            }
        });




        // ✅ Create PaymentIntent with user info and parcel ID
        app.post("/create-payment-intent", async (req, res) => {
            try {
                const { amount, user, parcelId } = req.body;

                // Basic validation
                if (!amount || amount <= 0) {
                    return res.status(400).json({ message: "Invalid amount" });
                }
                if (!user || !user.email) {
                    return res.status(400).json({ message: "User info required" });
                }

                // Create PaymentIntent
                const paymentIntent = await stripe.paymentIntents.create({
                    amount,
                    currency: "usd",
                    payment_method_types: ["card"],
                    metadata: {
                        userId: user.id || "",
                        userName: user.name || "",
                        userEmail: user.email,
                        parcelId: parcelId || "",
                    },
                });

                // Send clientSecret to frontend
                res.json({ clientSecret: paymentIntent.client_secret });
            } catch (error) {
                console.error("Error creating payment intent:", error);
                res.status(500).json({ message: "Server error" });
            }
        });
        ////////////////////////////////////////////////


        app.delete('/parcels/:id', async (req, res) => {
            const { id } = req.params;
            try {
                const result = await parcelsCollection.deleteOne({ _id: new ObjectId(id) });
                if (result.deletedCount === 0) {
                    return res.status(404).json({ message: 'Parcel not found' });
                }
                res.status(200).json({ message: 'Parcel deleted successfully' });
            } catch (err) {
                console.error('Error deleting parcel:', err);
                res.status(500).json({ message: 'Internal server error' });
            }
        });












        // Send a ping to confirm a successful connection
        await client.db("admin").command({ ping: 1 });
        console.log("Pinged your deployment. You successfully connected to MongoDB!");
    } finally {
        // Ensures that the client will close when you finish/error
        // await client.close();
    }
}
run().catch(console.dir);





// Test route
app.get("/", (req, res) => {
    res.send("Server is running...");
});

// Example POST route
app.post("/api/parcels", (req, res) => {
    const payload = req.body;
    console.log("Received parcel:", payload);

    // Just return the payload for now
    res.status(201).json({
        message: "Parcel received",
        data: payload
    });
});

app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
