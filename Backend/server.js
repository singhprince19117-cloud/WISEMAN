import express, { response } from "express";
import expressWs from "express-ws";
import "dotenv/config";
import cors from "cors";
import mongoose from "mongoose";
import chatRoutes from "./routes/chat.js"


const app = express();
expressWs(app);
const PORT = process.env.PORT;

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));
app.use(cors());

app.use("/api", chatRoutes);

app.listen(PORT, () => {
    console.log(`server is running on PORT ${PORT}`);
    connectDB();
})

const connectDB = async () => {

    try {
        await mongoose.connect(process.env.MONGO_URI);
        console.log("connected to DB");

    } catch (err) {
        console.log(err);
    }
}